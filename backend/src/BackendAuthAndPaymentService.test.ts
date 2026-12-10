import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { BackendAuthAndPaymentService } from './BackendAuthAndPaymentService';
import { FastifyInstanceLike, FastifyReplyLike, PgPoolLike } from './PlatformBackendServices';

describe('Section 103: BackendAuthAndPaymentService (scrypt + EdDSA JWT + Idempotent Webhook)', () => {
  it('registers user with scrypt, logs in with EdDSA JWT, and prevents duplicate webhook subscription extensions', async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const hmacSecret = 'test_zarinpal_webhook_secret_key_2026';

    const users = new Map<string, { id: string; email: string; password_hash: string; status: string }>();
    const seenTransactions = new Set<string>();
    let subscriptionInsertCount = 0;

    const paymentRows = new Map<string, { id: string; status: string }>();
    const runQuery = async <TRow>(sql: string, params: unknown[] = []) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [] as TRow[], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO users')) {
        const email = String(params[0]);
        const hash = String(params[1]);
        if (users.has(email)) throw new Error('UNIQUE_VIOLATION');
        const id = 'usr_103';
        users.set(email, { id, email, password_hash: hash, status: 'ACTIVE' });
        return { rows: [{ id } as unknown as TRow], rowCount: 1 };
      }
      if (sql.includes('SELECT id, password_hash, status FROM users')) {
        const u = users.get(String(params[0]));
        return { rows: u ? ([u] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
      }
      if (sql.includes('SELECT id, email, status FROM users')) {
        const u = [...users.values()].find((user) => user.id === String(params[0]));
        return {
          rows: u ? ([{ id: u.id, email: u.email, status: u.status }] as unknown as TRow[]) : [],
          rowCount: u ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO payment_transactions')) {
        const key = `${params[1]}:${params[2]}`;
        if (seenTransactions.has(key) || paymentRows.has(key)) {
          return { rows: [] as TRow[], rowCount: 0 };
        }
        seenTransactions.add(key);
        paymentRows.set(key, { id: 'tx_001', status: 'PENDING' });
        return { rows: [{ id: 'tx_001' } as unknown as TRow], rowCount: 1 };
      }
      if (sql.includes('SELECT id, status FROM payment_transactions')) {
        const key = `${params[0]}:${params[1]}`;
        const row = paymentRows.get(key);
        return {
          rows: row ? ([{ id: row.id, status: row.status }] as unknown as TRow[]) : [],
          rowCount: row ? 1 : 0,
        };
      }
      if (sql.includes('UPDATE payment_transactions SET status')) {
        for (const row of paymentRows.values()) {
          if (row.id === String(params[0])) row.status = 'VERIFIED_APPLIED';
        }
        return { rows: [] as TRow[], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO subscriptions')) {
        subscriptionInsertCount++;
        return { rows: [] as TRow[], rowCount: 1 };
      }
      return { rows: [] as TRow[], rowCount: 0 };
    };
    const mockDb: PgPoolLike = {
      query: runQuery,
      async connect() {
        return {
          query: runQuery,
          release() {},
        };
      },
    };

    const postRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const getRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const mockFastify: FastifyInstanceLike = {
      get(url, handler) { getRoutes.set(url, handler); },
      post(url, handler) {
        postRoutes.set(url, handler);
      },
    };

    const service = new BackendAuthAndPaymentService(mockDb, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: hmacSecret,
    });
    service.registerRoutes(mockFastify);

    const makeReply = () => {
      let statusCode = 200;
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status(c) {
          statusCode = c;
          return reply;
        },
        header() {
          return reply;
        },
        send(p) {
          payload = p;
          return p;
        },
      };
      return { reply, getStatus: () => statusCode, getPayload: () => payload };
    };

    // 1. Register user
    const regRep = makeReply();
    await postRoutes.get('/api/v1/auth/register')!(
      { body: { email: 'Editor@Studio.ir', password: 'StrongPassword2026!' }, headers: {} },
      regRep.reply,
    );
    assert.equal(regRep.getStatus(), 201);
    const token = regRep.getPayload().accessToken;
    const claims = service.verifyEdDsaJwt(token);
    assert.equal(claims.sub, 'usr_103');
    assert.equal(claims.email, 'editor@studio.ir');

    // 2. Login user
    const loginRep = makeReply();
    await postRoutes.get('/api/v1/auth/login')!(
      { body: { email: 'editor@studio.ir', password: 'StrongPassword2026!' }, headers: {} },
      loginRep.reply,
    );
    assert.equal(loginRep.getStatus(), 200);
    assert.equal(loginRep.getPayload().userId, 'usr_103');

    // 3. Read the authenticated account profile without exposing password hashes.
    const meRep = makeReply();
    await getRoutes.get('/api/v1/auth/me')!(
      { headers: { authorization: `Bearer ${token}` } },
      meRep.reply,
    );
    assert.equal(meRep.getStatus(), 200);
    assert.deepEqual(meRep.getPayload(), { userId: 'usr_103', email: 'editor@studio.ir', status: 'ACTIVE' });

    const unauthorizedMeRep = makeReply();
    await getRoutes.get('/api/v1/auth/me')!({ headers: {} }, unauthorizedMeRep.reply);
    assert.equal(unauthorizedMeRep.getStatus(), 401);

    // 4. Process payment webhook twice (idempotency check)
    const webhookBody = {
      gatewayName: 'ZARINPAL',
      gatewayTxId: 'A00000000000000000000000000123456',
      userId: 'usr_103',
      planTier: 'PRO_ANNUAL' as const,
      amountMinorUnits: 25000000,
      currency: 'IRR',
      status: 'PAID' as const,
    };
    const sigHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(JSON.stringify(webhookBody), 'utf8')
      .digest('hex');

    const whRep1 = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
      whRep1.reply,
    );
    assert.equal(whRep1.getPayload().processed, true);
    assert.equal(subscriptionInsertCount, 1);

    const whRep2 = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, headers: { 'x-gateway-signature': sigHex } },
      whRep2.reply,
    );
    assert.equal(whRep2.getPayload().processed, false);
    assert.equal(whRep2.getPayload().idempotentDuplicate, true);
    assert.equal(subscriptionInsertCount, 1, 'Duplicate webhook must not extend subscription twice');
  });
});

describe('BackendAuthAndPaymentService JWT verification policy', () => {
  it('requires JWT type and strict temporal claims, and expires at the exclusive exp boundary', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const service = new BackendAuthAndPaymentService({ async query() { return { rows: [], rowCount: 0 }; } }, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: 'test-secret',
    });
    const now = Math.floor(Date.now() / 1000);
    const makeToken = (claims: Record<string, unknown>, headerFields: Record<string, unknown> = { alg: 'EdDSA', typ: 'JWT' }) => {
      const header = Buffer.from(JSON.stringify(headerFields)).toString('base64url');
      const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
      const input = `${header}.${payload}`;
      const signature = crypto.sign(null, Buffer.from(input), privateKey).toString('base64url');
      return `${input}.${signature}`;
    };
    const validClaims = { sub: 'usr_test', email: 'test@example.com', iat: now, exp: now + 60 };

    assert.deepEqual(service.verifyEdDsaJwt(makeToken(validClaims)), {
      sub: 'usr_test',
      email: 'test@example.com',
    });
    assert.throws(() => service.verifyEdDsaJwt(makeToken(validClaims, { alg: 'EdDSA' })), /JWT_UNSUPPORTED_ALG/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      sub: 'usr_test', email: 'test@example.com', exp: now + 60,
    })), /JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, iat: now + 60,
    })), /JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, exp: now,
    })), /JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, nbf: 'later',
    })), /JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, iat: now - 1, exp: now - 1,
    })), /JWT_INVALID_CLAIMS/);
  });

  it('rejects expired JWTs at exp equality and malformed signature lengths', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const service = new BackendAuthAndPaymentService({ async query() { return { rows: [], rowCount: 0 }; } }, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: 'test-secret',
    });
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub: 'usr_test', email: 'test@example.com', iat: now - 10, exp: now,
    })).toString('base64url');
    const input = `${header}.${payload}`;
    const validSignature = crypto.sign(null, Buffer.from(input), privateKey);
    const expiredToken = `${input}.${validSignature.toString('base64url')}`;
    const shortSignature = `${input}.${validSignature.subarray(0, 63).toString('base64url')}`;
    assert.throws(() => service.verifyEdDsaJwt(expiredToken), /JWT_EXPIRED/);
    assert.throws(() => service.verifyEdDsaJwt(shortSignature), /JWT_INVALID_SIGNATURE/);
  });
});
