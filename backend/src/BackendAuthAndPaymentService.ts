import crypto from 'node:crypto';
import type { FastifyInstanceLike, PgPoolLike } from './PlatformBackendServices';
import { withPinnedPostgresTransaction } from './db/PinnedPostgresTransaction';

export interface AuthAndPaymentConfig {
  readonly ed25519PrivateKeyPem: string;
  readonly ed25519PublicKeyPem: string;
  readonly paymentWebhookHmacSecret: string;
  readonly accessTokenTtlSeconds?: number; // Default: 3600 seconds (1 hour)
}

/**
 * Section 103: Cryptographic Authentication (scrypt + EdDSA JWT) & Idempotent Payment Webhook Processor
 */
export class BackendAuthAndPaymentService {
  private readonly privateKeyObj: crypto.KeyObject;
  private readonly publicKeyObj: crypto.KeyObject;

  constructor(
    private readonly db: PgPoolLike,
    private readonly config: AuthAndPaymentConfig,
  ) {
    this.privateKeyObj = crypto.createPrivateKey(config.ed25519PrivateKeyPem);
    this.publicKeyObj = crypto.createPublicKey(config.ed25519PublicKeyPem);
  }

  public registerRoutes(fastify: FastifyInstanceLike): void {
    // 1. User registration with salted scrypt hash
    fastify.post<{ Body: { email: string; password: string } }>(
      '/api/v1/auth/register',
      async (request, reply) => {
        const rawEmail = request.body?.email;
        const password = request.body?.password;
        if (typeof rawEmail !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail.trim())) {
          return reply.status(400).send({
            error: 'INVALID_EMAIL',
            messageFa: 'نشانی ایمیل معتبر نیست.',
          });
        }
        const email = rawEmail.trim().toLowerCase();
        if (typeof password !== 'string' || password.length < 10) {
          return reply.status(400).send({
            error: 'WEAK_PASSWORD',
            messageFa: 'رمز عبور باید حداقل ۱۰ کاراکتر باشد.',
          });
        }

        const passwordHash = await this.hashPasswordScrypt(password);
        try {
          const res = await this.db.query<{ id: string }>(
            `INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id`,
            [email, passwordHash],
          );
          const userId = res.rows[0].id;
          const accessToken = this.issueEdDsaJwt({ sub: userId, email });
          return reply.status(201).send({ userId, accessToken });
        } catch (err: unknown) {
          const pgCode = (err as { code?: unknown } | null)?.code;
          const errMsg = err instanceof Error ? err.message : '';
          if (
            pgCode === '23505' ||
            /unique|duplicate/i.test(errMsg)
          ) {
            return reply.status(409).send({
              error: 'EMAIL_ALREADY_EXISTS',
              messageFa: 'این ایمیل قبلاً ثبت شده است.',
            });
          }
          return reply.status(500).send({
            error: 'REGISTRATION_FAILED',
            messageFa: 'خطای داخلی هنگام ثبت حساب کاربری رخ داد.',
          });
        }
      },
    );

    // 2. User login and EdDSA-signed JWT issuance
    fastify.post<{ Body: { email: string; password: string } }>(
      '/api/v1/auth/login',
      async (request, reply) => {
        const rawEmail = request.body?.email;
        const password = request.body?.password;
        if (typeof rawEmail !== 'string' || rawEmail.trim().length === 0 || typeof password !== 'string') {
          return reply.status(400).send({ error: 'INVALID_CREDENTIALS_PAYLOAD' });
        }
        const email = rawEmail.trim().toLowerCase();

        const res = await this.db.query<{
          id: string;
          password_hash: string;
          status: string;
        }>(`SELECT id, password_hash, status FROM users WHERE email = $1`, [email]);

        if (res.rows.length === 0 || res.rows[0].status !== 'ACTIVE') {
          return reply.status(401).send({ error: 'INVALID_CREDENTIALS' });
        }

        const valid = await this.verifyPasswordScrypt(password, res.rows[0].password_hash);
        if (!valid) {
          return reply.status(401).send({ error: 'INVALID_CREDENTIALS' });
        }

        const accessToken = this.issueEdDsaJwt({ sub: res.rows[0].id, email });
        return reply.send({ userId: res.rows[0].id, accessToken });
      },
    );

    // 3. Return only the authenticated account identity; never expose hashes or billing internals.
    fastify.get('/api/v1/auth/me', async (request, reply) => {
      const authorization = request.headers.authorization;
      if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
        return reply.status(401).send({ error: 'MISSING_BEARER_TOKEN' });
      }
      let claims: { sub: string; email: string };
      try {
        claims = this.verifyEdDsaJwt(authorization.slice(7).trim());
      } catch {
        return reply.status(401).send({ error: 'INVALID_OR_EXPIRED_TOKEN' });
      }
      try {
        const result = await this.db.query<{ id: string; email: string; status: string }>(
          'SELECT id, email, status FROM users WHERE id = $1 LIMIT 1',
          [claims.sub],
        );
        const account = result.rows[0];
        if (!account || account.status !== 'ACTIVE') {
          return reply.status(401).send({ error: 'ACCOUNT_INACTIVE' });
        }
        return reply.send({ userId: account.id, email: account.email, status: account.status });
      } catch {
        return reply.status(503).send({ error: 'AUTHENTICATION_UNAVAILABLE' });
      }
    });

    // 4. Payment Gateway Webhook with HMAC-SHA256 verification and PostgreSQL Idempotency Key
    fastify.post<{
      Headers: { 'x-gateway-signature'?: string };
      Body: {
        gatewayName: string;
        gatewayTxId: string;
        userId: string;
        planTier: 'PRO_MONTHLY' | 'PRO_ANNUAL' | 'STUDIO_ENTERPRISE';
        amountMinorUnits: number;
        currency: string;
        status: 'PAID' | 'REFUNDED';
      };
    }>('/api/v1/payments/webhook', async (request, reply) => {
      const signatureHex = request.headers['x-gateway-signature'] ?? '';
      const rawBodyCanonical = JSON.stringify(request.body);

      if (!this.verifyWebhookHmac(rawBodyCanonical, signatureHex)) {
        return reply.status(401).send({ error: 'WEBHOOK_INVALID_HMAC_SIGNATURE' });
      }

      const b = request.body;
      if (!b || typeof b !== 'object' || typeof b.userId !== 'string' || b.userId.trim().length === 0) {
        return reply.status(400).send({ error: 'WEBHOOK_INVALID_PAYLOAD' });
      }

      // AC-06-003: PAID and REFUNDED paths run inside a pinned Postgres transaction.
      if (b.status === 'REFUNDED') {
        try {
          await withPinnedPostgresTransaction(this.db, async (tx) => {
            // Idempotency / outcome row for refund events (unique on gateway pair).
            const refundInsert = await tx.query<{ id: string }>(
              `INSERT INTO payment_transactions
               (user_id, gateway_name, gateway_tx_id, plan_tier, amount_minor_units, currency, status)
               VALUES ($1, $2, $3, $4, $5, $6, 'REFUNDED')
               ON CONFLICT (gateway_name, gateway_tx_id) DO NOTHING
               RETURNING id`,
              [
                b.userId,
                typeof b.gatewayName === 'string' && b.gatewayName.trim() ? b.gatewayName : 'REFUND',
                typeof b.gatewayTxId === 'string' && b.gatewayTxId.trim()
                  ? b.gatewayTxId
                  : `refund:${b.userId}:${Date.now()}`,
                typeof b.planTier === 'string' ? b.planTier : 'PRO_MONTHLY',
                typeof b.amountMinorUnits === 'number' ? b.amountMinorUnits : 0,
                typeof b.currency === 'string' ? b.currency : 'IRR',
              ],
            );
            if (refundInsert.rows.length === 0) {
              return;
            }
            await tx.query(
              `UPDATE subscriptions SET status = 'CANCELLED' WHERE user_id = $1 AND status = 'ACTIVE'`,
              [b.userId],
            );
            await tx.query(`UPDATE offline_license_leases SET revoked = TRUE WHERE user_id = $1`, [
              b.userId,
            ]);
          });
        } catch (err) {
          return reply.status(500).send({
            error: 'WEBHOOK_REFUND_TX_FAILED',
            message: err instanceof Error ? err.message : String(err),
          });
        }
        return reply.send({ processed: true, action: 'SUBSCRIPTION_AND_LEASES_REVOKED' });
      }

      if (
        b.status !== 'PAID' ||
        typeof b.gatewayName !== 'string' ||
        b.gatewayName.trim().length === 0 ||
        typeof b.gatewayTxId !== 'string' ||
        b.gatewayTxId.trim().length === 0 ||
        typeof b.currency !== 'string' ||
        b.currency.trim().length === 0 ||
        (b.planTier !== 'PRO_MONTHLY' && b.planTier !== 'PRO_ANNUAL' && b.planTier !== 'STUDIO_ENTERPRISE') ||
        typeof b.amountMinorUnits !== 'number' ||
        !Number.isSafeInteger(b.amountMinorUnits) ||
        b.amountMinorUnits <= 0
      ) {
        return reply.status(400).send({ error: 'WEBHOOK_UNSUPPORTED_OR_INVALID_PAYMENT_STATE' });
      }

      const daysToAdd = b.planTier === 'PRO_ANNUAL' ? 365 : 30;
      try {
        const outcome = await withPinnedPostgresTransaction(this.db, async (tx) => {
          // Insert as PENDING first so a mid-TX failure cannot leave VERIFIED without subscription.
          const txInsert = await tx.query<{ id: string }>(
            `INSERT INTO payment_transactions
             (user_id, gateway_name, gateway_tx_id, plan_tier, amount_minor_units, currency, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
             ON CONFLICT (gateway_name, gateway_tx_id) DO NOTHING
             RETURNING id`,
            [
              b.userId,
              b.gatewayName,
              b.gatewayTxId,
              b.planTier,
              b.amountMinorUnits,
              b.currency,
            ],
          );

          let paymentId: string | null = txInsert.rows[0]?.id ?? null;
          if (!paymentId) {
            const existing = await tx.query<{ id: string; status: string }>(
              `SELECT id, status FROM payment_transactions
               WHERE gateway_name = $1 AND gateway_tx_id = $2
               FOR UPDATE`,
              [b.gatewayName, b.gatewayTxId],
            );
            const row = existing.rows[0];
            if (!row) {
              throw new Error('PAYMENT_IDEMPOTENCY_ROW_MISSING');
            }
            if (row.status === 'VERIFIED_APPLIED' || row.status === 'REFUNDED') {
              return { kind: 'duplicate' as const, transactionId: row.id };
            }
            // PENDING left by a prior crashed attempt: finish effects in this TX.
            paymentId = row.id;
          }

          await tx.query(
            `INSERT INTO subscriptions (user_id, plan_tier, status, current_period_start, current_period_end)
             VALUES ($1, $2, 'ACTIVE', NOW(), NOW() + ($3 || ' days')::interval)`,
            [b.userId, b.planTier, daysToAdd],
          );

          await tx.query(
            `UPDATE payment_transactions SET status = 'VERIFIED_APPLIED' WHERE id = $1`,
            [paymentId],
          );

          return { kind: 'applied' as const, transactionId: paymentId };
        });

        if (outcome.kind === 'duplicate') {
          return reply.status(200).send({
            processed: false,
            idempotentDuplicate: true,
            transactionId: outcome.transactionId,
          });
        }
        return reply.status(200).send({
          processed: true,
          transactionId: outcome.transactionId,
          daysAdded: daysToAdd,
        });
      } catch (err) {
        return reply.status(500).send({
          error: 'WEBHOOK_PAYMENT_TX_FAILED',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    });
  }

  /** Hash password with scrypt (N=16384, r=8, p=1) and random 16-byte salt */
  private async hashPasswordScrypt(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
    });
    return `${salt}:${derivedKey.toString('hex')}`;
  }

  private async verifyPasswordScrypt(password: string, storedHash: string): Promise<boolean> {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const expectedBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key)));
    });
    if (expectedBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, derivedBuf);
  }

  /** Issue standard JWT signed with EdDSA (Ed25519) */
  public issueEdDsaJwt(claims: { sub: string; email: string }): string {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString(
      'base64url',
    );
    const payload = Buffer.from(
      JSON.stringify({
        ...claims,
        iat: now,
        exp: now + (this.config.accessTokenTtlSeconds ?? 3600),
      }),
    ).toString('base64url');

    const signingInput = `${header}.${payload}`;
    const sig = crypto
      .sign(null, Buffer.from(signingInput, 'utf8'), this.privateKeyObj)
      .toString('base64url');
    return `${signingInput}.${sig}`;
  }

  public verifyEdDsaJwt(token: string): { sub: string; email: string } {
    if (typeof token !== 'string' || token.length > 8192) throw new Error('JWT_MALFORMED');
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some((part) => part.length === 0)) throw new Error('JWT_MALFORMED');
    const [header, payload, signatureBase64] = parts;

    let parsedHeader: { alg?: unknown; typ?: unknown };
    try {
      parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as {
        alg?: unknown;
        typ?: unknown;
      };
    } catch {
      throw new Error('JWT_MALFORMED');
    }
    if (!parsedHeader || typeof parsedHeader !== 'object' ||
        parsedHeader.alg !== 'EdDSA' || parsedHeader.typ !== 'JWT') {
      throw new Error('JWT_UNSUPPORTED_ALG');
    }

    const signature = Buffer.from(signatureBase64, 'base64url');
    if (signature.length !== 64 || !crypto.verify(
      null,
      Buffer.from(`${header}.${payload}`, 'utf8'),
      this.publicKeyObj,
      signature,
    )) {
      throw new Error('JWT_INVALID_SIGNATURE');
    }

    let decoded: {
      sub?: unknown;
      email?: unknown;
      iat?: unknown;
      exp?: unknown;
      nbf?: unknown;
    };
    try {
      decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        sub?: unknown;
        email?: unknown;
        iat?: unknown;
        exp?: unknown;
        nbf?: unknown;
      };
    } catch {
      throw new Error('JWT_MALFORMED');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded) ||
        typeof decoded.sub !== 'string' || decoded.sub.length === 0 || decoded.sub.length > 128 ||
        typeof decoded.email !== 'string' || decoded.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(decoded.email) ||
        typeof decoded.iat !== 'number' || !Number.isSafeInteger(decoded.iat) ||
        typeof decoded.exp !== 'number' || !Number.isSafeInteger(decoded.exp) ||
        decoded.exp <= decoded.iat || decoded.iat > nowSec ||
        (decoded.nbf !== undefined &&
          (typeof decoded.nbf !== 'number' || !Number.isSafeInteger(decoded.nbf)))) {
      throw new Error('JWT_INVALID_CLAIMS');
    }
    if (typeof decoded.nbf === 'number' && nowSec < decoded.nbf) {
      throw new Error('JWT_NOT_YET_VALID');
    }
    if (nowSec >= decoded.exp) throw new Error('JWT_EXPIRED');
    return { sub: decoded.sub, email: decoded.email };
  }

  private verifyWebhookHmac(rawPayload: string, providedHex: string): boolean {
    if (
      typeof this.config.paymentWebhookHmacSecret !== 'string' ||
      this.config.paymentWebhookHmacSecret.trim().length === 0
    ) {
      return false;
    }
    if (!providedHex || !/^[0-9a-fA-F]+$/.test(providedHex) || providedHex.length % 2 !== 0) {
      return false;
    }
    const expectedHex = crypto
      .createHmac('sha256', this.config.paymentWebhookHmacSecret)
      .update(rawPayload, 'utf8')
      .digest('hex');
    const expected = Buffer.from(expectedHex, 'hex');
    const provided = Buffer.from(providedHex, 'hex');
    return expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
  }
}
