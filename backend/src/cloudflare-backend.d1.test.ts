import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import worker, { type Env } from '../../cloudflare/backend/src/index';

const NOW = new Date();
const PERIOD_END = new Date(NOW.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);

async function withTimeout<T>(label: string, operation: Promise<T>, timeoutMs = 12_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createHarness() {
  const mf = new Miniflare({
    script: 'export default { fetch() { return new Response("test"); } };',
    modules: true,
    d1Databases: { DB: 'audiocode-license-integration' },
    compatibilityDate: '2026-08-06', // Maximum compatibility date supported by the pinned Miniflare workerd binary.
    compatibilityFlags: ['nodejs_compat'],
  });
  try {
    const db = await withTimeout('Miniflare getD1Database', mf.getD1Database('DB'));
    for (const file of ['0001_platform_core.sql', '0002_license_seat_index.sql']) {
    const sql = await readFile(new URL(`../../cloudflare/migrations/${file}`, import.meta.url), 'utf8');
    // Strip full-line SQL comments before splitting: comments may contain semicolons.
    const executableSql = sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
    for (const statement of executableSql.split(';').map((part) => part.trim()).filter(Boolean)) {
      const result = await withTimeout(`D1 migration ${file}`, db.prepare(statement).run());
      assert.equal((result as { success: boolean }).success, true, `migration statement failed: ${statement.slice(0, 80)}`);
    }
  }
  const pair = crypto.generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const rateLimitKeys: string[] = [];
  const env: Env = {
    DB: db,
    AUTH_RATE_LIMITER: { async limit({ key }) { rateLimitKeys.push(key); return { success: true }; } },
    USAGE_RATE_LIMITER: { async limit({ key }) { rateLimitKeys.push(key); return { success: true }; } },
    ERROR_RATE_LIMITER: { async limit({ key }) { rateLimitKeys.push(key); return { success: true }; } },
    LICENSE_RATE_LIMITER: { async limit({ key }) { rateLimitKeys.push(key); return { success: true }; } },
    ED25519_PRIVATE_KEY_PEM: privatePem,
    ED25519_PUBLIC_KEY_PEM: publicPem,
    ED25519_KEY_ID: 'integration-test-key-v1',
    ED25519_KEY_VERSION: '1',
  };
    return { mf, db, env, rateLimitKeys };
  } catch (error) {
    await withTimeout('Miniflare dispose', mf.dispose(), 5_000);
    throw error;
  }
}

async function register(env: Env) {
  const email = `integration-${crypto.randomUUID()}@example.test`;
  const response = await withTimeout('registration request', worker.fetch(new Request('https://worker.test/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.20' },
    body: JSON.stringify({ email, password: 'StrongPassword2026!' }),
  }), env));
  assert.equal(response.status, 201);
  return { ...(await response.json() as { userId: string; accessToken: string }), email };
}

async function seedSubscription(db: Awaited<ReturnType<Miniflare['getD1Database']>>, userId: string, planTier: string) {
  const subscriptionId = crypto.randomUUID();
  await withTimeout('seed subscription', db.prepare(`
    INSERT INTO subscriptions (
      subscription_id, user_id, plan_tier, status, current_period_start, current_period_end
    ) VALUES (?, ?, ?, 'ACTIVE', ?, ?)
  `).bind(subscriptionId, userId, planTier, NOW.toISOString(), PERIOD_END).run());
  return subscriptionId;
}

async function seedLease(
  db: Awaited<ReturnType<Miniflare['getD1Database']>>,
  userId: string,
  subscriptionId: string,
  fingerprint: string,
  issuedAt: string,
) {
  await withTimeout('seed active device lease', db.batch([
    db.prepare(`
      INSERT INTO device_seats (user_id, device_fingerprint_hash, created_at, last_seen_at, revoked_at)
      VALUES (?, ?, ?, ?, NULL)
    `).bind(userId, fingerprint, issuedAt, issuedAt),
    db.prepare(`
      INSERT INTO offline_license_leases (
        lease_id, user_id, subscription_id, device_fingerprint_hash, signing_key_id, issued_at, expires_at, revoked_at
      ) VALUES (?, ?, ?, ?, 'integration-test-key-v1', ?, ?, NULL)
    `).bind(crypto.randomUUID(), userId, subscriptionId, fingerprint, issuedAt, PERIOD_END),
  ]));
}

function leaseRequest(token: string, fingerprint: string) {
  return new Request('https://worker.test/api/v1/license/lease', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.20',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ deviceFingerprintHash: fingerprint }),
  });
}

async function activeFingerprints(db: Awaited<ReturnType<Miniflare['getD1Database']>>, userId: string) {
  const result = await withTimeout('read active fingerprints', db.prepare(`
    SELECT DISTINCT lower(device_fingerprint_hash) AS fingerprint
    FROM offline_license_leases
    WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
    ORDER BY fingerprint
  `).bind(userId, new Date().toISOString()).all<{ fingerprint: string }>());
  const rows = (result as { results: Array<{ fingerprint: string }> }).results;
  return rows.map((row) => row.fingerprint);
}

test('health endpoint verifies the bound D1 database is queryable', async () => {
  const { mf, env } = await createHarness();
  try {
    const response = await worker.fetch(new Request('https://worker.test/healthz'), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      service: 'audiocode-backend',
      status: 'ok',
      database: 'connected',
    });
  } finally {
    await mf.dispose();
  }
});

test('authenticated account profile returns only active identity fields', async () => {
  const { mf, env } = await createHarness();
  try {
    const account = await register(env);
    const response = await worker.fetch(new Request('https://worker.test/api/v1/auth/me', {
      method: 'GET',
      headers: { Authorization: `Bearer ${account.accessToken}` },
    }), env);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      userId: account.userId,
      email: account.email,
      status: 'ACTIVE',
    });

    const missingToken = await worker.fetch(new Request('https://worker.test/api/v1/auth/me'), env);
    assert.equal(missingToken.status, 401);
  } finally {
    await mf.dispose();
  }
});

test('D1 serializes concurrent lease issuance and evicts oldest distinct devices without exceeding plan seats', async () => {
  const { mf, db, env, rateLimitKeys } = await createHarness();
  try {
    const account = await register(env);
    const subscriptionId = await seedSubscription(db, account.userId, 'PRO_MONTHLY');
    await seedLease(db, account.userId, subscriptionId, HASH_A, '2026-11-01T00:00:00.000Z');
    await seedLease(db, account.userId, subscriptionId, HASH_B, '2026-11-02T00:00:00.000Z');

    const responses = await withTimeout('concurrent lease requests', Promise.all([
      worker.fetch(leaseRequest(account.accessToken, HASH_C), env),
      worker.fetch(leaseRequest(account.accessToken, HASH_D), env),
    ]), 20_000);
    assert.deepEqual(responses.map((response) => response.status), [200, 200]);
    assert.deepEqual(await activeFingerprints(db, account.userId), [HASH_C, HASH_D]);
    assert.ok(rateLimitKeys.includes('license-lease:' + account.userId));

    const rows = await db.prepare(`
      SELECT device_fingerprint_hash AS fingerprint, revoked_at
      FROM offline_license_leases WHERE user_id = ? ORDER BY issued_at ASC
    `).bind(account.userId).all<{ fingerprint: string; revoked_at: string | null }>();
    assert.ok(rows.results.some((row: { fingerprint: string; revoked_at: string | null }) => row.fingerprint === HASH_A && row.revoked_at !== null));
    assert.ok(rows.results.some((row: { fingerprint: string; revoked_at: string | null }) => row.fingerprint === HASH_B && row.revoked_at !== null));
  } finally {
    await mf.dispose();
  }
});

test('D1 keeps the current device when a subscription tier is downgraded', async () => {
  const { mf, db, env, rateLimitKeys } = await createHarness();
  try {
    const account = await register(env);
    const subscriptionId = await seedSubscription(db, account.userId, 'PRO_MONTHLY');
    await seedLease(db, account.userId, subscriptionId, HASH_A, '2026-11-01T00:00:00.000Z');
    await seedLease(db, account.userId, subscriptionId, HASH_B, '2026-11-02T00:00:00.000Z');
    await withTimeout('downgrade subscription', db.prepare("UPDATE subscriptions SET plan_tier = 'FREE_TRIAL' WHERE subscription_id = ?")
      .bind(subscriptionId).run());

    const response = await withTimeout('downgrade lease request', worker.fetch(leaseRequest(account.accessToken, HASH_B), env));
    assert.equal(response.status, 200);
    assert.deepEqual(await activeFingerprints(db, account.userId), [HASH_B]);
  } finally {
    await mf.dispose();
  }
});

test('D1 rolls back lease revocation and seat changes when lease insertion fails', async () => {
  const { mf, db, env, rateLimitKeys } = await createHarness();
  try {
    const account = await register(env);
    const subscriptionId = await seedSubscription(db, account.userId, 'PRO_MONTHLY');
    await seedLease(db, account.userId, subscriptionId, HASH_A, '2026-11-01T00:00:00.000Z');
    await seedLease(db, account.userId, subscriptionId, HASH_B, '2026-11-02T00:00:00.000Z');
    await withTimeout('create rollback trigger', db.prepare(`
      CREATE TRIGGER fail_license_insert
      BEFORE INSERT ON offline_license_leases
      BEGIN SELECT RAISE(ABORT, 'intentional integration rollback'); END
    `).run());

    const response = await withTimeout('rollback lease request', worker.fetch(leaseRequest(account.accessToken, HASH_C), env));
    assert.equal(response.status, 500);
    assert.deepEqual(await activeFingerprints(db, account.userId), [HASH_A, HASH_B]);

    const currentSeat = await withTimeout('read rolled-back existing seat', db.prepare(`
      SELECT revoked_at FROM device_seats WHERE user_id = ? AND device_fingerprint_hash = ?
    `).bind(account.userId, HASH_A).first<{ revoked_at: string | null }>());
    assert.equal((currentSeat as { revoked_at: string | null } | null)?.revoked_at, null);
    const newSeat = await withTimeout('read rolled-back new seat', db.prepare(`
      SELECT device_fingerprint_hash FROM device_seats WHERE user_id = ? AND device_fingerprint_hash = ?
    `).bind(account.userId, HASH_C).first<{ device_fingerprint_hash: string }>());
    assert.equal(newSeat as { device_fingerprint_hash: string } | null, null);
  } finally {
    await mf.dispose();
  }
});

test('usage events are authenticated, idempotent and store only allowlisted metrics', async () => {
  const { mf, db, env, rateLimitKeys } = await createHarness();
  try {
    const account = await register(env);
    const event = {
      eventType: 'TRANSCRIPTION_COMPLETED',
      idempotencyKey: 'usage-event-0001',
      quantity: 1,
      durationMs: 120_000,
      appVersion: '1.4.0',
      platform: 'WINDOWS',
    };
    const send = (body: unknown, token = account.accessToken) => worker.fetch(new Request('https://worker.test/api/v1/usage/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.21', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }), env);
    const first = await withTimeout('first usage event', send(event));
    assert.equal(first.status, 201);
    const firstBody = await first.json() as { eventId: string; duplicate: boolean };
    assert.equal(firstBody.duplicate, false);

    const duplicate = await withTimeout('duplicate usage event', send(event));
    assert.equal(duplicate.status, 200);
    const duplicateBody = await duplicate.json() as { eventId: string; duplicate: boolean };
    assert.equal(duplicateBody.eventId, firstBody.eventId);
    assert.equal(duplicateBody.duplicate, true);

    const conflict = await withTimeout('idempotency conflict', send({ ...event, quantity: 2 }));
    assert.equal(conflict.status, 409);
    const unapproved = await withTimeout('reject transcript field', send({ ...event, transcript: 'private transcript text' }));
    assert.equal(unapproved.status, 400);
    const unauthenticated = await withTimeout('reject unauthenticated usage', send(event, ''));
    assert.equal(unauthenticated.status, 401);

    const rows = await withTimeout('read usage ledger', db.prepare(`
      SELECT event_id, event_type, quantity, duration_ms, app_version, platform
      FROM usage_events WHERE user_id = ?
    `).bind(account.userId).all<{ event_id: string; event_type: string; quantity: number; duration_ms: number; app_version: string; platform: string }>());
    const stored = (rows as { results: Array<{ event_id: string; event_type: string; quantity: number; duration_ms: number; app_version: string; platform: string }> }).results;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].event_type, 'TRANSCRIPTION_COMPLETED');
    assert.equal(stored[0].quantity, 1);
    assert.equal(stored[0].duration_ms, 120_000);
    assert.equal(stored[0].app_version, '1.4.0');
    assert.equal(stored[0].platform, 'WINDOWS');
    assert.ok(rateLimitKeys.includes('usage-events:' + account.userId));
  } finally {
    await withTimeout('Miniflare dispose', mf.dispose(), 5_000);
  }
});

test('error reports reject raw stack/message fields and persist only generated sanitized metadata', async () => {
  const { mf, db, env, rateLimitKeys } = await createHarness();
  try {
    const account = await register(env);
    const report = {
      errorCode: 'ASR_MODEL_LOAD_FAILED',
      component: 'LocalASR',
      severity: 'ERROR',
      appVersion: '1.4.0',
      platform: 'WINDOWS',
    };
    const send = (body: unknown) => worker.fetch(new Request('https://worker.test/api/v1/errors/report', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.22',
        Authorization: `Bearer ${account.accessToken}`,
      },
      body: JSON.stringify(body),
    }), env);
    const unsafe = await withTimeout('reject raw error content', send({
      ...report, message: 'C:/Users/Person/private/project.wav', stackTrace: 'raw stack trace',
    }));
    assert.equal(unsafe.status, 400);

    const response = await withTimeout('sanitized error report', send(report));
    assert.equal(response.status, 201);
    const result = await response.json() as { reportId: string; accepted: boolean };
    assert.equal(result.accepted, true);

    const stored = await withTimeout('read sanitized error report', db.prepare(`
      SELECT error_code, component, severity, sanitized_message, fingerprint
      FROM error_reports WHERE report_id = ?
    `).bind(result.reportId).first<{ error_code: string; component: string; severity: string; sanitized_message: string; fingerprint: string }>());
    const row = stored as { error_code: string; component: string; severity: string; sanitized_message: string; fingerprint: string } | null;
    assert.ok(row);
    assert.equal(row.error_code, 'ASR_MODEL_LOAD_FAILED');
    assert.equal(row.component, 'LocalASR');
    assert.equal(row.severity, 'ERROR');
    assert.equal(row.sanitized_message, 'LocalASR reported ASR_MODEL_LOAD_FAILED');
    assert.match(row.fingerprint, /^[a-f0-9]{64}$/);
    assert.equal(row.sanitized_message.includes('C:/Users'), false);
    assert.equal(row.sanitized_message.includes('raw stack trace'), false);
    assert.ok(rateLimitKeys.includes('error-report:' + account.userId));
  } finally {
    await withTimeout('Miniflare dispose', mf.dispose(), 5_000);
  }
});

test('workerd supports the required Ed25519 and scrypt Node crypto APIs', async () => {
  const mf = new Miniflare({
    script: `
      import crypto from 'node:crypto';
      export default {
        async fetch() {
          const pair = crypto.generateKeyPairSync('ed25519');
          const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
          const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
          const privateKey = crypto.createPrivateKey(privatePem);
          const publicKey = crypto.createPublicKey(publicPem);
          const payload = Buffer.from('audiocode-node-crypto-runtime-check', 'utf8');
          const signature = crypto.sign(null, payload, privateKey);
          const verified = crypto.verify(null, payload, publicKey, signature);
          const derived = await new Promise((resolve, reject) => {
            crypto.scrypt('AudioCode-runtime-test', 'audiocode-salt', 64, (error, key) => {
              if (error) reject(error);
              else resolve(key);
            });
          });
          return Response.json({
            verified,
            keyType: privateKey.asymmetricKeyType,
            scryptBytes: derived.length
          });
        }
      };
    `,
    modules: true,
    compatibilityDate: '2026-08-03',
    compatibilityFlags: ['nodejs_compat'],
  });
  try {
    const response = await withTimeout('workerd node:crypto request', mf.dispatchFetch('https://worker.test/crypto'));
    assert.equal(response.status, 200);
    const result = await response.json() as { verified: boolean; keyType: string; scryptBytes: number };
    assert.equal(result.verified, true);
    assert.equal(result.keyType, 'ed25519');
    assert.equal(result.scryptBytes, 64);
  } finally {
    await withTimeout('Miniflare crypto dispose', mf.dispose(), 5_000);
  }
});
