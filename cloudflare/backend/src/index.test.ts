import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { verifyAccessToken, type Env } from './index';
interface User { user_id: string; email: string; password_hash: string; status: string; role: 'USER' | 'ADMIN' }
interface AnalyticsEventRow {
  id: string;
  occurred_at: string;
  event_name: string;
  actor_user_id: string | null;
  surface: string;
  referrer_class: string;
  idempotency_key: string | null;
  props_json: string;
}
function harness() {
  const users = new Map<string, User>();
  const analyticsEvents: AnalyticsEventRow[] = [];
  const analyticsDeadLetters: Array<{ reason: string; payload_json: string }> = [];
  const analyticsRollups = new Map<string, { day: string; event_name: string; surface: string; event_count: number; unique_actors: number }>();
  const batchQueries: string[][] = [];
  let authenticatedUserStatus = 'ACTIVE';
  let authenticatedUserRole: 'USER' | 'ADMIN' = 'USER';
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
          if (query.includes('INSERT INTO revoked_jtis')) {
            return { success: true, meta: { changes: 1 } };
          }
          if (query.includes('INSERT INTO auth_lifecycle_tokens')) {
            return { success: true, meta: { changes: 1 } };
          }
          if (query.includes('INSERT INTO analytics_ingest_dead_letters')) {
            analyticsDeadLetters.push({
              reason: String(values[1] ?? ''),
              payload_json: String(values[2] ?? ''),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (query.includes('INSERT INTO analytics_daily_rollups')) {
            const [day, eventName, surface, uniqueDelta] = values as [string, string, string, number];
            const key = `${day}|${eventName}|${surface}`;
            const existing = analyticsRollups.get(key);
            if (existing) {
              existing.event_count += 1;
              existing.unique_actors += Number(uniqueDelta) || 0;
            } else {
              analyticsRollups.set(key, {
                day,
                event_name: eventName,
                surface,
                event_count: 1,
                unique_actors: Number(uniqueDelta) || 0,
              });
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (query.includes('INSERT INTO analytics_events')) {
            const [
              id, occurredAt, eventName, _eventVersion, actorUserId, _sessionId,
              surface, referrerClass, _country, _pathClass, propsJson, idempotencyKey,
            ] = values as [
              string, string, string, number, string | null, string | null,
              string, string, string | null, string | null, string, string | null,
            ];
            if (idempotencyKey && analyticsEvents.some((e) => e.idempotency_key === idempotencyKey)) {
              throw new Error('UNIQUE constraint failed: analytics_events.idempotency_key');
            }
            analyticsEvents.push({
              id,
              occurred_at: occurredAt,
              event_name: eventName,
              actor_user_id: actorUserId,
              surface,
              referrer_class: referrerClass,
              idempotency_key: idempotencyKey,
              props_json: propsJson,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (!query.includes('INSERT INTO users')) throw new Error('Unexpected D1 run: ' + query.slice(0, 80));
          const [id, email, hash] = values as [string, string, string];
          if ([...users.values()].some((u) => u.email.toLowerCase() === email.toLowerCase())) throw new Error('D1_ERROR: UNIQUE constraint failed: users.email');
          users.set(id, { user_id: id, email, password_hash: hash, status: 'ACTIVE', role: 'USER' });
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          if (query.includes('SELECT 1 AS ready')) return { ready: 1 } as T;
          if (query.includes('FROM revoked_jtis')) return null;
          if (query.includes('COUNT(*) AS events')) {
            return { events: analyticsEvents.length, unique_actors: new Set(analyticsEvents.map((e) => e.actor_user_id).filter(Boolean)).size } as T;
          }
          if (query.includes('FROM system_admin_memberships')) {
            return null;
          }
          if (query.includes('FROM users WHERE user_id')) {
            const [userId] = values as [string];
            if (userId === 'usr_test') {
              const row: Record<string, unknown> = {
                user_id: userId,
                status: authenticatedUserStatus,
                token_version: 1,
                email_verified: 1,
                mfa_enabled: 0,
              };
              if (query.includes('role') || query.includes('SELECT role')) row.role = authenticatedUserRole;
              // authenticateBearer selects without role column name in SELECT list sometimes —
              // always expose role for resolveAnalyticsRole which SELECTs role alone.
              row.role = authenticatedUserRole;
              return row as T;
            }
            const found = users.get(userId);
            if (!found) return null;
            const row: Record<string, unknown> = {
              user_id: found.user_id,
              status: found.status,
              token_version: 1,
              email_verified: 0,
              mfa_enabled: 0,
              role: found.role,
            };
            return row as T;
          }
          if (!query.includes('FROM users WHERE email')) throw new Error('Unexpected D1 first');
          const [email] = values as [string];
          const found = [...users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase());
          return (found
            ? { ...found, token_version: 1, email_verified: 0, mfa_enabled: 0 }
            : null) as T | null;
        },
        async all<T>() {
          if (query.includes('event_name AS eventName')) {
            const counts = new Map<string, number>();
            for (const e of analyticsEvents) counts.set(e.event_name, (counts.get(e.event_name) ?? 0) + 1);
            return { results: [...counts.entries()].map(([eventName, count]) => ({ eventName, count })) } as { results: T[] };
          }
          if (query.includes('GROUP BY surface')) {
            const counts = new Map<string, number>();
            for (const e of analyticsEvents) counts.set(e.surface, (counts.get(e.surface) ?? 0) + 1);
            return { results: [...counts.entries()].map(([surface, count]) => ({ surface, count })) } as { results: T[] };
          }
          if (query.includes('FROM analytics_daily_rollups')) {
            return {
              results: [...analyticsRollups.values()].map((r) => ({
                day: r.day,
                count: r.event_count,
                uniqueActors: r.unique_actors,
              })),
            } as { results: T[] };
          }
          if (query.includes('referrer_class AS referrerClass')) {
            const counts = new Map<string, number>();
            for (const e of analyticsEvents) counts.set(e.referrer_class, (counts.get(e.referrer_class) ?? 0) + 1);
            return { results: [...counts.entries()].map(([referrerClass, count]) => ({ referrerClass, count })) } as { results: T[] };
          }
          return { results: [] };
        },
      }, { query });
    },
    async batch(statements) {
      batchQueries.push(statements.map((statement) => (statement as unknown as { query: string }).query));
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
    env, users, publicPem, privatePem, batchQueries, analyticsEvents, analyticsDeadLetters, analyticsRollups,
    setBatchLeaseRow(row: Record<string, unknown> | null) { batchLeaseRow = row; },
    setAuthenticatedUserStatus(status: string) { authenticatedUserStatus = status; },
    setAuthenticatedUserRole(role: 'USER' | 'ADMIN') { authenticatedUserRole = role; },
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
  return signedTokenWithClaims(privatePem, {
    sub,
    email: 'test@example.com',
    iat: now,
    exp: exp ?? now + 3600,
    iss: 'avapardaz-platform',
    aud: 'avapardaz-api',
    jti: crypto.randomUUID(),
    tokenVersion: 1,
    keyVersion: 1,
  });
}
test('registration retains legacy scrypt storage and EdDSA JWT claims', async () => {
  const { env, users, publicPem } = harness();
  const response = await worker.fetch(post('/platform-api/api/v1/auth/register', { email: 'Editor@Studio.ir', password: 'StrongPassword2026!' }), env);
  assert.equal(response.status, 201);
  const session = await response.json() as { userId: string; accessToken: string };
  const user = users.get(session.userId);
  assert.ok(user);
  assert.match(user.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/i);
  assert.deepEqual(verifyAccessToken(session.accessToken, publicPem).email, 'editor@studio.ir');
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
  const healthy = await response.json() as Record<string, unknown>;
  assert.equal(healthy.service, 'audiocode-backend');
  assert.equal(healthy.status, 'ok');
  assert.equal(healthy.database, 'connected');
  assert.equal(healthy.readinessStatus, 'HEALTHY');
  assert.equal(healthy.contractVersion, 'aud13-health-v1');
});

test('health returns degraded when the D1 binding is unavailable', async () => {
  const { env } = harness();
  const unavailable = {
    ...env,
    DB: { prepare() { throw new Error('D1 unavailable'); }, batch: async () => [] },
  } as unknown as Env;
  const response = await worker.fetch(new Request('https://worker.test/healthz'), unavailable);
  assert.equal(response.status, 503);
  const degraded = await response.json() as Record<string, unknown>;
  assert.equal(degraded.service, 'audiocode-backend');
  assert.equal(degraded.status, 'degraded');
  assert.equal(degraded.database, 'unavailable');
  assert.equal(degraded.readinessStatus, 'UNAVAILABLE');
  assert.equal(degraded.contractVersion, 'aud13-health-v1');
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
  const base = {
    sub: 'usr_test',
    email: 'test@example.com',
    iss: 'avapardaz-platform',
    aud: 'avapardaz-api',
    jti: 'jti-temporal',
    tokenVersion: 1,
  };
  const invalidClaims = [
    { ...base, exp: now + 3600 },
    { ...base, iat: now + 60, exp: now + 3600 },
    { ...base, iat: now, exp: now },
    { ...base, iat: now, exp: now + 3600, nbf: 'later' },
  ];
  for (const claims of invalidClaims) {
    assert.throws(
      () => verifyAccessToken(signedTokenWithClaims(privatePem, claims), publicPem, now),
      /JWT_INVALID_CLAIMS/,
    );
  }
  assert.throws(
    () => verifyAccessToken(signedTokenWithClaims(privatePem, {
      ...base, iat: now, exp: now + 60, iss: 'wrong-iss',
    }), publicPem, now),
    /JWT_WRONG_ISS/,
  );
  assert.throws(
    () => verifyAccessToken(signedTokenWithClaims(privatePem, {
      ...base, iat: now, exp: now + 60, aud: 'wrong-aud',
    }), publicPem, now),
    /JWT_WRONG_AUD/,
  );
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

test('cross-site mutations with Sec-Fetch-Site=cross-site are refused', async () => {
  const { env } = harness();
  const response = await worker.fetch(post('/api/v1/auth/register', {
    email: 'cross@example.com', password: 'StrongPassword2026!',
  }, { 'Sec-Fetch-Site': 'cross-site' }), env);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'CROSS_SITE_MUTATION_REFUSED' });
});

test('auth/me returns role from users.role and JWT carries no admin claim', async () => {
  const { env, privatePem, setAuthenticatedUserRole } = harness();
  setAuthenticatedUserRole('ADMIN');
  const token = signedToken(privatePem);
  const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  assert.equal(claims.role, undefined);
  assert.equal(claims.typ, undefined);
  const response = await worker.fetch(new Request('https://worker.test/api/v1/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json() as { role: string; userId: string };
  assert.equal(body.role, 'ADMIN');
  assert.equal(body.userId, 'usr_test');
});

test('admin analytics traffic requires ADMIN role (403 for USER)', async () => {
  const { env, privatePem, setAuthenticatedUserRole } = harness();
  setAuthenticatedUserRole('USER');
  const denied = await worker.fetch(new Request('https://worker.test/api/v1/admin/analytics/traffic', {
    headers: { Authorization: `Bearer ${signedToken(privatePem)}` },
  }), env);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), {
    error: { code: 'FORBIDDEN', message: 'Admin role required' },
  });
});

test('admin analytics traffic succeeds for ADMIN and returns traffic contract', async () => {
  const { env, privatePem, setAuthenticatedUserRole } = harness();
  setAuthenticatedUserRole('ADMIN');
  // Seed one event first.
  await worker.fetch(post('/api/v1/analytics/events', {
    events: [{ eventName: 'page_view', surface: 'landing', idempotencyKey: 'pv-1' }],
  }, { Authorization: `Bearer ${signedToken(privatePem)}` }), env);

  const response = await worker.fetch(new Request('https://worker.test/api/v1/admin/analytics/traffic', {
    headers: { Authorization: `Bearer ${signedToken(privatePem)}` },
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json() as {
    contractVersion: string;
    totals: { events: number };
    byEvent: Array<{ eventName: string; count: number }>;
  };
  assert.equal(body.contractVersion, 'analytics-traffic-v1');
  assert.ok(body.totals.events >= 1);
  assert.ok(body.byEvent.some((row) => row.eventName === 'page_view'));
});

test('analytics ingest accepts allowlisted events and rejects private content props', async () => {
  const { env, analyticsEvents, analyticsDeadLetters } = harness();
  const ok = await worker.fetch(post('/api/v1/analytics/events', {
    events: [{
      eventName: 'cta_click',
      surface: 'landing',
      idempotencyKey: 'cta-1',
      props: { cta: 'start', transcript: 'SECRET', audioUrl: 'https://x/a.wav' },
    }],
  }), env);
  assert.equal(ok.status, 202);
  const accepted = await ok.json() as { accepted: number; rejected: number };
  assert.equal(accepted.accepted, 1);
  assert.equal(analyticsEvents.length, 1);
  const props = JSON.parse(analyticsEvents[0].props_json) as Record<string, unknown>;
  assert.equal(props.cta, 'start');
  assert.equal(props.transcript, undefined);
  assert.equal(props.audioUrl, undefined);

  const bad = await worker.fetch(post('/api/v1/analytics/events', {
    events: [{ eventName: 'not_a_real_event', surface: 'landing' }],
  }), env);
  assert.equal(bad.status, 202);
  const rejected = await bad.json() as { rejected: number };
  assert.equal(rejected.rejected, 1);
  assert.ok(analyticsDeadLetters.length >= 1);
});

test('analytics ingest is idempotent on idempotencyKey', async () => {
  const { env, analyticsEvents } = harness();
  const body = {
    events: [{ eventName: 'studio_open', surface: 'studio', idempotencyKey: 'studio-dup' }],
  };
  const first = await worker.fetch(post('/api/v1/analytics/events', body), env);
  const second = await worker.fetch(post('/api/v1/analytics/events', body), env);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  const secondBody = await second.json() as { duplicates: number };
  assert.equal(secondBody.duplicates, 1);
  assert.equal(analyticsEvents.length, 1);
});

test('admin analytics without bearer is 401', async () => {
  const { env } = harness();
  const response = await worker.fetch(new Request('https://worker.test/api/v1/admin/analytics/traffic'), env);
  assert.equal(response.status, 401);
});
