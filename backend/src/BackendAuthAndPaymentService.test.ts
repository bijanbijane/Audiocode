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
    const hmacSecret = crypto.randomBytes(32).toString('hex');

    const users = new Map<string, { id: string; email: string; password_hash: string; status: string }>();
    const seenTransactions = new Set<string>();
    let subscriptionInsertCount = 0;
    let inTx = false;
    let txOps: Array<() => void> = [];

    const mockDb: PgPoolLike = {
      async query<TRow>(sql: string, params: unknown[] = []) {
        if (sql === 'BEGIN') {
          inTx = true;
          txOps = [];
          return { rows: [], rowCount: 0 };
        }
        if (sql === 'COMMIT') {
          for (const op of txOps) op();
          inTx = false;
          txOps = [];
          return { rows: [], rowCount: 0 };
        }
        if (sql === 'ROLLBACK') {
          inTx = false;
          txOps = [];
          return { rows: [], rowCount: 0 };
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
          return { rows: u ? ([{ id: u.id, email: u.email, status: u.status }] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
        }
        if (sql.includes('INSERT INTO payment_transactions')) {
          const key = `${params[1]}:${params[2]}`;
          const run = () => {
            if (seenTransactions.has(key)) return;
            seenTransactions.add(key);
          };
          if (inTx) {
            if (seenTransactions.has(key)) {
              return { rows: [], rowCount: 0 };
            }
            txOps.push(run);
            return { rows: [{ id: 'tx_001' } as unknown as TRow], rowCount: 1 };
          }
          if (seenTransactions.has(key)) {
            return { rows: [], rowCount: 0 };
          }
          seenTransactions.add(key);
          return { rows: [{ id: 'tx_001' } as unknown as TRow], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO subscriptions')) {
          const run = () => {
            subscriptionInsertCount++;
          };
          if (inTx) {
            txOps.push(run);
            return { rows: [], rowCount: 1 };
          }
          subscriptionInsertCount++;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE subscriptions') || sql.includes('UPDATE offline_license_leases') || sql.includes('revoked_jtis')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE users SET password_hash')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT id FROM users WHERE email')) {
          const u = users.get(String(params[0]));
          return { rows: u ? ([{ id: u.id }] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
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
      jwtIssuer: 'avapardaz-platform',
      jwtAudience: 'avapardaz-api',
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
    assert.equal(claims.iss, 'avapardaz-platform');
    assert.equal(claims.aud, 'avapardaz-api');
    assert.ok(claims.jti);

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
    assert.equal(meRep.getPayload().userId, 'usr_103');
    assert.equal(meRep.getPayload().email, 'editor@studio.ir');
    assert.equal(meRep.getPayload().status, 'ACTIVE');

    const unauthorizedMeRep = makeReply();
    await getRoutes.get('/api/v1/auth/me')!({ headers: {} }, unauthorizedMeRep.reply);
    assert.equal(unauthorizedMeRep.getStatus(), 401);

    // 4. Process payment webhook twice (idempotency check) — HMAC over exact raw bytes
    const webhookBody = {
      gatewayName: 'ZARINPAL',
      gatewayTxId: 'A00000000000000000000000000123456',
      userId: 'usr_103',
      planTier: 'PRO_ANNUAL' as const,
      amountMinorUnits: 25000000,
      currency: 'IRR',
      status: 'PAID' as const,
    };
    const rawBody = JSON.stringify(webhookBody);
    const sigHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(rawBody, 'utf8')
      .digest('hex');

    const whRep1 = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, rawBody, headers: { 'x-gateway-signature': sigHex } },
      whRep1.reply,
    );
    assert.equal(whRep1.getPayload().processed, true);
    assert.equal(subscriptionInsertCount, 1);

    const whRep2 = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, rawBody, headers: { 'x-gateway-signature': sigHex } },
      whRep2.reply,
    );
    assert.equal(whRep2.getPayload().processed, false);
    assert.equal(whRep2.getPayload().idempotentDuplicate, true);
    assert.equal(subscriptionInsertCount, 1, 'Duplicate webhook must not extend subscription twice');

    // Invalid HMAC
    const badHmac = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, rawBody, headers: { 'x-gateway-signature': 'ab'.repeat(32) } },
      badHmac.reply,
    );
    assert.equal(badHmac.getStatus(), 401);

    // Whitespace change vs parsed object must fail when raw differs
    const whitespaceRaw = rawBody.replace(':', ' : ');
    const whitespaceRep = makeReply();
    await postRoutes.get('/api/v1/payments/webhook')!(
      { body: webhookBody, rawBody: whitespaceRaw, headers: { 'x-gateway-signature': sigHex } },
      whitespaceRep.reply,
    );
    assert.equal(whitespaceRep.getStatus(), 401);

    // Logout then reuse → deny
    const logoutRep = makeReply();
    await postRoutes.get('/api/v1/auth/logout')!(
      { body: {}, headers: { authorization: `Bearer ${token}` } },
      logoutRep.reply,
    );
    assert.equal(logoutRep.getPayload().revoked, true);
    assert.throws(() => service.verifyEdDsaJwt(token), /JWT_REVOKED/);
  });
});

describe('BackendAuthAndPaymentService JWT verification policy', () => {
  it('requires iss/aud and rejects wrong/missing claims', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const service = new BackendAuthAndPaymentService({ async query() { return { rows: [], rowCount: 0 }; } }, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: crypto.randomBytes(32).toString('hex'),
      jwtIssuer: 'avapardaz-platform',
      jwtAudience: 'avapardaz-api',
    });
    const now = Math.floor(Date.now() / 1000);
    const makeToken = (claims: Record<string, unknown>, headerFields: Record<string, unknown> = { alg: 'EdDSA', typ: 'JWT' }) => {
      const header = Buffer.from(JSON.stringify(headerFields)).toString('base64url');
      const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
      const input = `${header}.${payload}`;
      const signature = crypto.sign(null, Buffer.from(input), privateKey).toString('base64url');
      return `${input}.${signature}`;
    };
    const validClaims = {
      sub: 'usr_test',
      email: 'test@example.com',
      iat: now,
      exp: now + 60,
      iss: 'avapardaz-platform',
      aud: 'avapardaz-api',
      jti: 'jti-1',
      tokenVersion: 1,
      keyVersion: 1,
    };

    const verified = service.verifyEdDsaJwt(makeToken(validClaims));
    assert.equal(verified.sub, 'usr_test');
    assert.equal(verified.iss, 'avapardaz-platform');

    assert.throws(() => service.verifyEdDsaJwt(makeToken(validClaims, { alg: 'EdDSA' })), /JWT_UNSUPPORTED_ALG/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, iss: 'other-iss',
    })), /JWT_WRONG_ISS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, aud: 'other-aud',
    })), /JWT_WRONG_AUD/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      sub: 'usr_test', email: 'test@example.com', exp: now + 60, aud: 'avapardaz-api', jti: 'j', tokenVersion: 1,
    })), /JWT_MISSING_ISS|JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, iss: undefined as unknown as string,
    })), /JWT_MISSING_ISS|JWT_INVALID_CLAIMS/);
    assert.throws(() => service.verifyEdDsaJwt(makeToken({
      ...validClaims, nbf: now + 120,
    })), /JWT_NOT_YET_VALID/);
  });

  it('rejects expired JWTs at exp equality and malformed signature lengths', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const service = new BackendAuthAndPaymentService({ async query() { return { rows: [], rowCount: 0 }; } }, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: crypto.randomBytes(32).toString('hex'),
      jwtIssuer: 'avapardaz-platform',
      jwtAudience: 'avapardaz-api',
    });
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub: 'usr_test',
      email: 'test@example.com',
      iat: now - 10,
      exp: now,
      iss: 'avapardaz-platform',
      aud: 'avapardaz-api',
      jti: 'jti-exp',
      tokenVersion: 1,
      keyVersion: 1,
    })).toString('base64url');
    const input = `${header}.${payload}`;
    const validSignature = crypto.sign(null, Buffer.from(input), privateKey);
    const expiredToken = `${input}.${validSignature.toString('base64url')}`;
    const shortSignature = `${input}.${validSignature.subarray(0, 63).toString('base64url')}`;
    assert.throws(() => service.verifyEdDsaJwt(expiredToken), /JWT_EXPIRED/);
    assert.throws(() => service.verifyEdDsaJwt(shortSignature), /JWT_INVALID_SIGNATURE/);
  });
});

describe('AC-10-010 account lifecycle routes', () => {
  it('verify-email replay and MFA step-up gate commercial ops', async () => {
    process.env.AUDIOCODE_TEST_CAPTURE_TOKENS = '1';
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const users = new Map([['a@b.co', { id: 'u1', email: 'a@b.co', password_hash: 'x', status: 'ACTIVE' }]]);
    const mockDb: PgPoolLike = {
      async query<TRow>(sql: string, params: unknown[] = []) {
        if (sql.includes('SELECT id FROM users WHERE email')) {
          const u = users.get(String(params[0]));
          return { rows: u ? ([{ id: u.id }] as unknown as TRow[]) : [], rowCount: u ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    const postRoutes = new Map<string, (req: any, reply: FastifyReplyLike) => Promise<unknown>>();
    const mockFastify: FastifyInstanceLike = {
      get() {},
      post(url, handler) { postRoutes.set(url, handler); },
    };
    const service = new BackendAuthAndPaymentService(mockDb, {
      ed25519PrivateKeyPem: privatePem,
      ed25519PublicKeyPem: publicPem,
      paymentWebhookHmacSecret: crypto.randomBytes(32).toString('hex'),
      jwtIssuer: 'avapardaz-platform',
      jwtAudience: 'avapardaz-api',
    });
    service.registerRoutes(mockFastify);
    const token = service.issueEdDsaJwt({ sub: 'u1', email: 'a@b.co' });

    const makeReply = () => {
      let statusCode = 200;
      let payload: any = null;
      const reply: FastifyReplyLike = {
        status(c) { statusCode = c; return reply; },
        header() { return reply; },
        send(p) { payload = p; return p; },
      };
      return { reply, getStatus: () => statusCode, getPayload: () => payload };
    };

    const reqRep = makeReply();
    await postRoutes.get('/api/v1/auth/verify-email/request')!(
      { body: { email: 'a@b.co' }, headers: {} },
      reqRep.reply,
    );
    const capture = reqRep.getPayload().testCaptureToken as string;
    assert.ok(capture);

    const conf1 = makeReply();
    await postRoutes.get('/api/v1/auth/verify-email/confirm')!(
      { body: { userId: 'u1', token: capture }, headers: {} },
      conf1.reply,
    );
    assert.equal(conf1.getPayload().verified, true);

    const conf2 = makeReply();
    await postRoutes.get('/api/v1/auth/verify-email/confirm')!(
      { body: { userId: 'u1', token: capture }, headers: {} },
      conf2.reply,
    );
    assert.equal(conf2.getStatus(), 400);
    assert.equal(conf2.getPayload().error, 'TOKEN_REPLAY');

    const mfaSeed = crypto.randomBytes(16).toString('hex');
    const enable = makeReply();
    await postRoutes.get('/api/v1/auth/mfa/enable')!(
      { body: { seed: mfaSeed }, headers: { authorization: `Bearer ${token}` } },
      enable.reply,
    );
    assert.equal(enable.getPayload().enabled, true);

    const life = service.getLifecycleForTests();
    assert.equal(
      life.assertProtectedCommercialOp({ userId: 'u1', verificationRequired: true, mfaRequired: true }).code,
      'MFA_STEP_UP_REQUIRED',
    );

    const challenge = 'c1';
    const proof = life.hashToken(`${mfaSeed}:${challenge}`);
    const step = makeReply();
    await postRoutes.get('/api/v1/auth/mfa/step-up')!(
      {
        body: { seed: mfaSeed, challenge, proof },
        headers: { authorization: `Bearer ${token}` },
      },
      step.reply,
    );
    assert.equal(step.getPayload().stepUp, true);
    assert.equal(
      life.assertProtectedCommercialOp({ userId: 'u1', verificationRequired: true, mfaRequired: true }).ok,
      true,
    );
  });
});
