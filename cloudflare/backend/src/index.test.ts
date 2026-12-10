import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { verifyAccessToken, type Env } from './index';
interface User { user_id: string; email: string; password_hash: string; status: string }
function harness() {
  const users = new Map<string, User>();
  const subscriptions = new Map<string, { subscription_id: string; user_id: string; plan_tier: string }>();
  const batchQueries: string[][] = [];
  let authenticatedUserStatus = 'ACTIVE';
  let batchLeaseRow: Record<string, unknown> | null = {
    licenseId: 'lease-test-001',
    userId: 'usr_test',
    planTier: 'PRO_MONTHLY',
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    deviceFingerprintHash: 'a'.repeat(64),
  };
  const pair = crypto.generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const env: Env = {
    DB: {
      prepare(query: string) {
      let values: unknown[] = [];
      return Object.assign({
        bind(...args: unknown[]) { values = args; return this; },
        async run() {
          if (query.includes('INSERT INTO users')) {
            const [id, email, hash] = values as [string, string, string];
            if ([...users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new Error('D1_ERROR: UNIQUE constraint failed: users.email');
            users.set(id, { user_id: id, email, password_hash: hash, status: 'ACTIVE' });
            return { success: true, meta: { changes: 1 } };
          }
          throw new Error('Unexpected D1 run');
        },
        async first<T>() {
          if (query.includes('SELECT 1 AS ready')) return { ready: 1 } as T;
          if (query.includes('FROM users WHERE user_id')) {
            const [userId] = values as [string];
            return (userId === 'usr_test'
              ? { user_id: userId, status: authenticatedUserStatus }
              : null) as T | null;
          }
          if (!query.includes('FROM users WHERE email')) throw new Error('Unexpected D1 first');
          const [email] = values as [string];
          const found = [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase());
          return (found ? { ...found } : null) as T | null;
        },
      }, { query, values: () => values });
    },
    async batch(statements) {
      const queries = statements.map((statement) => (statement as unknown as { query: string }).query);
      batchQueries.push(queries);
      // Registration: user + FREE_TRIAL subscription in one D1 batch.
      if (queries.length === 2 && queries[0].includes('INSERT INTO users') && queries[1].includes('INSERT INTO subscriptions')) {
        const userStatement = statements[0] as unknown as { values: () => unknown[] };
        const subStatement = statements[1] as unknown as { values: () => unknown[] };
        const [id, email, hash] = userStatement.values() as [string, string, string];
        if ([...users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) {
          throw new Error('D1_ERROR: UNIQUE constraint failed: users.email');
        }
        users.set(id, { user_id: id, email, password_hash: hash, status: 'ACTIVE' });
        const [subscriptionId, userId, , ,] = subStatement.values() as [string, string, string, string];
        subscriptions.set(subscriptionId, { subscription_id: subscriptionId, user_id: userId, plan_tier: 'FREE_TRIAL' });
        return [
          { success: true, meta: { changes: 1 } },
          { success: true, meta: { changes: 1 } },
        ];
      }
      return statements.map((_statement, index) => index === 4
        ? { success: true, results: batchLeaseRow ? [batchLeaseRow] : [] }
        : { success: true, meta: { changes: 1 } });
    },
    },
    AUTH_RATE_LIMITER: { async limit() { return { success: true }; } },
    USAGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ERROR_RATE_LIMITER: { async limit() { return { success: true }; } },
    LICENSE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ED25519_PRIVATE_KEY_PEM: privatePem, ED25519_PUBLIC_KEY_PEM: publicPem,
    ED25519_KEY_ID: 'test-ed25519-v1', ED25519_KEY_VERSION: '1',
  };
  return {
    env, users, subscriptions, publicPem, privatePem, batchQueries,
    setBatchLeaseRow(row: Record<string, unknown> | null) { batchLeaseRow = row; },
    setAuthenticatedUserStatus(status: string) { authenticatedUserStatus = status; },
  };
}
function post(path: string, body: unknown, extraHeaders: Record<string, string> = {}) {
  return new Request(`https://worker.test${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10', ...extraHeaders },
    body: JSON.stringify(body),
  });
}
function signedTokenWithClaims(privatePem: string, claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${crypto.sign(null, Buffer.from(input), crypto.createPrivateKey(privatePem)).toString('base64url')}`;
}
function signedToken(privatePem: string, sub = 'usr_test', exp?: number): string {
  const now = Math.floor(Date.now() / 1000);
  return signedTokenWithClaims(privatePem, { sub, email: 'test@example.com', iat: now, exp: exp ?? now + 3600 });
}
test('registration retains legacy scrypt storage and EdDSA JWT claims', async () => {
  const { env, users, subscriptions, publicPem, batchQueries } = harness();
  const response = await worker.fetch(post('/platform-api/api/v1/auth/register', { email: 'Editor@Studio.ir', password: 'StrongPassword2026!' }), env);
  assert.equal(response.status, 201);
  const session = await response.json() as { userId: string; accessToken: string };
  const user = users.get(session.userId);
  assert.ok(user);
  assert.match(user.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/i);
  assert.deepEqual(verifyAccessToken(session.accessToken, publicPem).email, 'editor@studio.ir');
  const trial = [...subscriptions.values()].find((row) => row.user_id === session.userId);
  assert.ok(trial);
  assert.equal(trial.plan_tier, 'FREE_TRIAL');
  assert.ok(batchQueries.some((queries) =>
    queries.length === 2 &&
    queries[0].includes('INSERT INTO users') &&
    queries[1].includes('INSERT INTO subscriptions') &&
    queries[1].includes("FREE_TRIAL"),
  ));
});
test('login accepts valid scrypt hash and rejects wrong password', async () => {
  const { env } = harness();
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'editor@studio.ir', password: 'StrongPassword2026!' }), env)).status, 201);
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'EDITOR@STUDIO.IR', password: 'StrongPassword2026!' }), env)).status, 200);
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'editor@studio.ir', password: 'incorrect-password' }), env)).status, 401);
});
test('invalid email, weak password and duplicate registration are rejected', async () => {
  const { env, users } = harness();
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'invalid', password: 'StrongPassword2026!' }), env)).status, 400);
  assert.equal((await worker.fetch(post('/api/v1/auth/register', { email: 'valid@example.com', password: 'short' }), env)).status, 400);
  const body = { email: 'valid@example.com', password: 'StrongPassword2026!' };
  assert.equal((await worker.fetch(post('/api/v1/auth/register', body), env)).status, 201);
  assert.equal((await worker.fetch(post('/api/v1/auth/register', body), env)).status, 409);
  assert.equal(users.size, 1);
});

test('authentication endpoints reject unexpected request properties and oversized email values', async () => {
  const { env, users } = harness();
  const registration = await worker.fetch(post('/api/v1/auth/register', {
    email: 'extra@example.com', password: 'StrongPassword2026!', transcript: 'must-not-be-accepted',
  }), env);
  assert.equal(registration.status, 400);
  const login = await worker.fetch(post('/api/v1/auth/login', {
    email: 'extra@example.com', password: 'StrongPassword2026!', userId: 'usr_attacker',
  }), env);
  assert.equal(login.status, 400);
  const oversizedEmail = await worker.fetch(post('/api/v1/auth/register', {
    email: 'a'.repeat(250) + '@example.com', password: 'StrongPassword2026!',
  }), env);
  assert.equal(oversizedEmail.status, 400);
  assert.equal(users.size, 0);
});
test('authentication fails closed when rate limiter is missing', async () => {
  const { env } = harness();
  const withoutLimiter = { ...env, AUTH_RATE_LIMITER: undefined } as unknown as Env;
  assert.equal((await worker.fetch(post('/api/v1/auth/login', { email: 'x@example.com', password: 'StrongPassword2026!' }), withoutLimiter)).status, 503);
});

test('public route table preserves verified methods and public prefix', async () => {
  const { env } = harness();
  const get = (path: string) => worker.fetch(new Request('https://worker.test' + path), env);

  assert.equal((await get('/healthz')).status, 200);
  assert.equal((await get('/platform-api/api/v1/crypto/public-key')).status, 200);
  assert.equal((await get('/platform-api/api/v1/auth/me')).status, 401);
  assert.equal((await worker.fetch(post('/platform-api/api/v1/auth/register', {
    email: 'route-register@example.com', password: 'StrongPassword2026!',
  }), env)).status, 201);
  assert.equal((await worker.fetch(post('/platform-api/api/v1/auth/login', {
    email: 'route-register@example.com', password: 'StrongPassword2026!',
  }), env)).status, 200);
});

test('incorrect platform paths and methods return 404', async () => {
  const { env } = harness();
  const incorrectPaths = [
    '/platform-api/api/v1/auth/sign-up',
    '/platform-api/api/v1/auth/signin',
    '/platform-api/api/v1/crypto/publicKeys',
    '/platform-api/api/v1/usage/event',
    '/platform-api/api/v1/errors/reports',
    '/platform-api/api/v1/license',
  ];
  for (const path of incorrectPaths) {
    const response = await worker.fetch(new Request('https://worker.test' + path), env);
    assert.equal(response.status, 404, path);
  }

  assert.equal((await worker.fetch(new Request('https://worker.test/api/v1/auth/register'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://worker.test/api/v1/auth/login'), env)).status, 404);
});
test('public key discovery rejects mismatched signing keys', async () => {
  const { env } = harness();
  const other = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const mismatch = { ...env, ED25519_PUBLIC_KEY_PEM: other } as Env;
  assert.equal((await worker.fetch(new Request('https://worker.test/api/v1/crypto/public-key'), mismatch)).status, 503);
});
test('health verifies D1 readiness without requiring signing secrets', async () => {
  const { env } = harness();
  const withoutSigningKeys = {
    ...env,
    ED25519_PRIVATE_KEY_PEM: undefined,
    ED25519_PUBLIC_KEY_PEM: undefined,
    ED25519_KEY_ID: undefined,
    ED25519_KEY_VERSION: undefined,
  } as unknown as Env;
  const response = await worker.fetch(new Request('https://worker.test/healthz'), withoutSigningKeys);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    service: 'audiocode-backend',
    status: 'ok',
    database: 'connected',
  });
});

test('health returns degraded when the D1 binding is unavailable', async () => {
  const { env } = harness();
  const unavailable = {
    ...env,
    DB: { prepare() { throw new Error('D1 unavailable'); }, batch: async () => [] },
  } as unknown as Env;
  const response = await worker.fetch(new Request('https://worker.test/healthz'), unavailable);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    service: 'audiocode-backend',
    status: 'degraded',
    database: 'unavailable',
  });
});

test('offline lease issuance preserves the legacy signed envelope and batches seat enforcement atomically', async () => {
  const { env, publicPem, privatePem, batchQueries } = harness();
  const token = signedToken(privatePem);
  const response = await worker.fetch(post('/api/v1/license/lease', {
    deviceFingerprintHash: 'a'.repeat(64),
    displayName: 'AudioCode Studio',
  }, { Authorization: `Bearer ${token}` }), env);
  assert.equal(response.status, 200);
  const envelope = await response.json() as {
    payload: { licenseId: string; userId: string; planTier: string; plan: string; offlineGraceExpiresAtUnixSec: number; subscriptionExpiresAtUnixSec: number };
    payloadBase64: string; payloadCanonicalBase64: string; signatureBase64: string;
    ed25519SignatureHex: string; algorithm: string; keyVersion: number; keyId: string;
  };
  assert.equal(envelope.algorithm, 'Ed25519');
  assert.equal(envelope.keyVersion, 1);
  assert.equal(envelope.keyId, 'test-ed25519-v1');
  assert.equal(envelope.payload.userId, 'usr_test');
  assert.equal(envelope.payload.planTier, 'PRO_MONTHLY');
  assert.equal(envelope.payload.plan, 'PRO');
  assert.equal(envelope.payload.offlineGraceExpiresAtUnixSec, envelope.payload.subscriptionExpiresAtUnixSec);
  assert.equal(envelope.payloadBase64, envelope.payloadCanonicalBase64);
  assert.equal(envelope.ed25519SignatureHex, Buffer.from(envelope.signatureBase64, 'base64').toString('hex'));
  assert.equal(crypto.verify(null, Buffer.from(envelope.payloadBase64), crypto.createPublicKey(publicPem), Buffer.from(envelope.signatureBase64, 'base64')), true);
  assert.equal(batchQueries.length, 1);
  assert.equal(batchQueries[0].length, 5);
  assert.match(batchQueries[0][0], /UPDATE offline_license_leases[\s\S]*LIMIT COALESCE/);
  assert.match(batchQueries[0][0], /COUNT\(DISTINCT lower\(active\.device_fingerprint_hash\)\)/);
  assert.ok(batchQueries[0][0].includes("WHEN 'FREE_TRIAL' THEN 1"));
  assert.ok(batchQueries[0][0].includes("WHEN 'PRO_MONTHLY' THEN 2"));
  assert.ok(batchQueries[0][0].includes("WHEN 'PRO_ANNUAL' THEN 3"));
  assert.ok(batchQueries[0][0].includes("WHEN 'STUDIO_ENTERPRISE' THEN 10"));
  assert.ok(batchQueries[0][0].includes("s.plan_tier IN ('FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')"));
  assert.ok(batchQueries[0][0].includes("ORDER BY MIN(l.issued_at) ASC"));
  assert.ok(batchQueries[0][1].includes("NOT EXISTS"));
  assert.match(batchQueries[0][2], /ON CONFLICT\(user_id, device_fingerprint_hash\) DO UPDATE/);
  assert.match(batchQueries[0][3], /INSERT INTO offline_license_leases/);
});

test('offline lease route requires a valid bearer token and binds ownership to its subject', async () => {
  const { env, privatePem, batchQueries } = harness();
  const noToken = await worker.fetch(post('/api/v1/license/lease', { deviceFingerprintHash: 'a'.repeat(64) }), env);
  assert.equal(noToken.status, 401);
  const mismatch = await worker.fetch(post('/api/v1/license/lease', {
    userId: 'usr_other', deviceFingerprintHash: 'a'.repeat(64),
  }, { Authorization: `Bearer ${signedToken(privatePem)}` }), env);
  assert.equal(mismatch.status, 403);
  assert.equal(batchQueries.length, 0);
});

test('offline lease route rejects legacy fingerprint hash mismatch before D1 writes', async () => {
  const { env, privatePem, batchQueries } = harness();
  const response = await worker.fetch(post('/api/v1/license/lease', {
    deviceFingerprintHash: 'a'.repeat(64), deviceFingerprint: 'unrelated-device-fingerprint',
  }, { Authorization: `Bearer ${signedToken(privatePem)}` }), env);
  assert.equal(response.status, 403);
  assert.equal(batchQueries.length, 0);
});

test('offline lease route rejects unapproved fields and oversized display names before D1 writes', async () => {
  const { env, privatePem, batchQueries } = harness();
  const token = signedToken(privatePem);
  const unexpected = await worker.fetch(post('/api/v1/license/lease', {
    deviceFingerprintHash: 'a'.repeat(64), audioPath: '/private/audio.wav',
  }, { Authorization: `Bearer ${token}` }), env);
  assert.equal(unexpected.status, 400);
  const oversizedName = await worker.fetch(post('/api/v1/license/lease', {
    deviceFingerprintHash: 'a'.repeat(64), displayName: 'x'.repeat(129),
  }, { Authorization: `Bearer ${token}` }), env);
  assert.equal(oversizedName.status, 400);
  assert.equal(batchQueries.length, 0);
});

test('offline lease route fails closed when no active subscription is returned', async () => {
  const { env, privatePem, batchQueries, setBatchLeaseRow } = harness();
  setBatchLeaseRow(null);
  const response = await worker.fetch(post('/api/v1/license/lease', {
    deviceFingerprintHash: 'a'.repeat(64),
  }, { Authorization: `Bearer ${signedToken(privatePem)}` }), env);
  assert.equal(response.status, 403);
  assert.equal(batchQueries.length, 1);
});

test('request bodies larger than the limit are rejected without creating an account', async () => {
  const { env, users } = harness();
  const oversized = JSON.stringify({
    email: 'oversized@example.com',
    password: 'StrongPassword2026!',
    padding: 'x'.repeat(9000),
  });
  const response = await worker.fetch(new Request('https://worker.test/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
    body: oversized,
  }), env);
  assert.equal(response.status, 400);
  assert.equal(users.size, 0);
});


test('JWT verifier rejects missing, future, inconsistent and malformed temporal claims', () => {
  const { publicPem, privatePem } = harness();
  const now = Math.floor(Date.now() / 1000);
  const invalidClaims = [
    { sub: 'usr_test', email: 'test@example.com', exp: now + 3600 },
    { sub: 'usr_test', email: 'test@example.com', iat: now + 60, exp: now + 3600 },
    { sub: 'usr_test', email: 'test@example.com', iat: now, exp: now },
    { sub: 'usr_test', email: 'test@example.com', iat: now, exp: now + 3600, nbf: 'later' },
  ];
  for (const claims of invalidClaims) {
    assert.throws(
      () => verifyAccessToken(signedTokenWithClaims(privatePem, claims), publicPem, now),
      /JWT_INVALID_CLAIMS/,
    );
  }
});

test('protected routes immediately reject inactive accounts and do not write data', async () => {
  const { env, privatePem, batchQueries, setAuthenticatedUserStatus } = harness();
  setAuthenticatedUserStatus('SUSPENDED');
  const token = signedToken(privatePem);
  const routes = [
    ['/api/v1/usage/events', { eventType: 'APP_LAUNCH', idempotencyKey: 'app-launch-001', appVersion: '1.0.0', platform: 'linux' }],
    ['/api/v1/errors/report', { errorCode: 'RENDER_FAILED', component: 'renderer', severity: 'ERROR', appVersion: '1.0.0', platform: 'linux' }],
    ['/api/v1/license/lease', { deviceFingerprintHash: 'a'.repeat(64) }],
  ] as const;
  for (const [path, body] of routes) {
    const response = await worker.fetch(post(path, body, { Authorization: `Bearer ${token}` }), env);
    assert.equal(response.status, 401, path);
    assert.deepEqual(await response.json(), { error: 'ACCOUNT_INACTIVE' });
  }
  assert.equal(batchQueries.length, 0);
});

test('JWT expiration is exclusive at the exp boundary', () => {
  const { publicPem, privatePem } = harness();
  const expiredAtBoundary = signedToken(privatePem, 'usr_test', 1_800_000_000);
  assert.throws(
    () => verifyAccessToken(expiredAtBoundary, publicPem, 1_800_000_000),
    /JWT_EXPIRED/,
  );
});

test('rate limiting returns 429 for a limit and 503 for a binding outage', async () => {
  const { env } = harness();
  const limitedEnv = {
    ...env,
    AUTH_RATE_LIMITER: {
      async limit({ key }: { key: string }) {
        assert.equal(key, 'auth:login:203.0.113.10');
        return { success: false };
      },
    },
  } as Env;
  const limited = await worker.fetch(post('/api/v1/auth/login', {
    email: 'person@example.com', password: 'StrongPassword2026!',
  }), limitedEnv);
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'RATE_LIMITED' });

  const unavailableEnv = {
    ...env,
    AUTH_RATE_LIMITER: { async limit() { throw new Error('rate limiter unavailable'); } },
  } as Env;
  const unavailable = await worker.fetch(post('/api/v1/auth/login', {
    email: 'person@example.com', password: 'StrongPassword2026!',
  }), unavailableEnv);
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: 'RATE_LIMIT_UNAVAILABLE' });
});

test('login applies an account-scoped rate limit after the per-IP limit', async () => {
  const { env } = harness();
  const keys: string[] = [];
  const limitedEnv = {
    ...env,
    AUTH_RATE_LIMITER: {
      async limit({ key }: { key: string }) {
        keys.push(key);
        return { success: !key.startsWith('auth:login:email:') };
      },
    },
  } as Env;
  const response = await worker.fetch(post('/api/v1/auth/login', {
    email: 'Person@Example.com', password: 'StrongPassword2026!',
  }), limitedEnv);
  const emailDigest = crypto.createHash('sha256').update('person@example.com', 'utf8').digest('hex');
  assert.equal(response.status, 429);
  assert.deepEqual(keys, [
    'auth:login:203.0.113.10',
    'auth:login:email:' + emailDigest,
  ]);
});
