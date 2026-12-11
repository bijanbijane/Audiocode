import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker, { type Env } from './index';

type Row = Record<string, unknown>;

function createMemoryDb() {
  const tables: Record<string, Row[]> = {
    users: [],
    subscriptions: [],
    payment_orders: [],
    payment_webhook_events: [],
    device_seats: [],
    offline_license_leases: [],
    usage_events: [],
    account_profiles: [],
    system_admin_memberships: [],
    admin_grant_requests: [],
    admin_audit_events: [],
    support_cases: [],
    support_messages: [],
    notifications: [],
    notification_preferences: [],
    admin_incidents: [],
    analytics_daily_rollups: [],
    revoked_jtis: [],
    auth_lifecycle_tokens: [],
    admin_audit_head: [{ singleton: 1, last_event_id: null, last_integrity_hash: null }],
    admin_bootstrap_grants: [],
    user_mfa_secrets: [],
  };

  function matchesWhere(row: Row, where: string, values: unknown[]): boolean {
    if (!where.trim()) return true;
    // Very small subset sufficient for these contract tests.
    if (where.includes('jti = ?')) {
      return row.jti === values[0];
    }
    if (where.includes('user_id = ?') && where.includes("status = 'ACTIVE'") && where.includes('role =')) {
      return row.user_id === values[0] && row.status === 'ACTIVE' && row.role === values[1];
    }
    if (where.includes('user_id = ?') && where.includes("status = 'ACTIVE'")) {
      return row.user_id === values[0] && row.status === 'ACTIVE';
    }
    if (where.includes('user_id = ?') && where.includes('device_fingerprint_hash = ?')) {
      return row.user_id === values[0] && row.device_fingerprint_hash === values[1];
    }
    if (where.includes('user_id = ?')) return row.user_id === values[0];
    if (where.includes('membership_id = ?')) return row.membership_id === values[0];
    if (where.includes('request_id = ?')) return row.request_id === values[0];
    if (where.includes('case_id = ?') && where.includes('user_id = ?')) {
      return row.case_id === values[0] && row.user_id === values[1];
    }
    if (where.includes('case_id = ?')) return row.case_id === values[0];
    if (where.includes('incident_id = ?')) return row.incident_id === values[0];
    if (where.includes('email = ?') || where.includes('email LIKE ?')) {
      const email = String(values[0]).replace(/%/g, '').toLowerCase();
      return String(row.email ?? '').toLowerCase().includes(email);
    }
    if (where.includes("status = 'ACTIVE'") && where.includes("role = 'SUPER_ADMIN'")) {
      return row.status === 'ACTIVE' && row.role === 'SUPER_ADMIN';
    }
    if (where.includes("status = 'ACTIVE'")) return row.status === 'ACTIVE';
    return true;
  }

  function tableFromQuery(query: string): string | null {
    const from = /FROM\s+(\w+)/i.exec(query);
    if (from) return from[1];
    const into = /INTO\s+(\w+)/i.exec(query);
    if (into) return into[1];
    const update = /UPDATE\s+(\w+)/i.exec(query);
    if (update) return update[1];
    return null;
  }

  return {
    tables,
    prepare(query: string) {
      let values: unknown[] = [];
      const api = {
        bind(...args: unknown[]) {
          values = args;
          return api;
        },
        async run() {
          if (query.includes('SELECT 1 AS ready')) return { success: true, results: [{ ready: 1 }] };
          const table = tableFromQuery(query);
          if (!table || !tables[table]) return { success: true, meta: { changes: 0 }, results: [] };

          if (/^INSERT/i.test(query)) {
            if (table === 'users') {
              const [user_id, email, password_hash] = values as string[];
              if (tables.users.some((u) => String(u.email).toLowerCase() === email.toLowerCase())) {
                throw new Error('UNIQUE constraint failed: users.email');
              }
              tables.users.push({
                user_id,
                email,
                password_hash,
                status: 'ACTIVE',
                email_verified: 0,
                token_version: 1,
                mfa_enabled: 0,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'auth_lifecycle_tokens' || table === 'revoked_jtis' || table === 'admin_bootstrap_grants' || table === 'user_mfa_secrets') {
              const row: Row = {};
              // Best-effort column mapping for contract tests.
              if (table === 'revoked_jtis') {
                Object.assign(row, { jti: values[0], user_id: values[1], expires_at: values[2] });
              } else if (table === 'auth_lifecycle_tokens') {
                Object.assign(row, {
                  token_hash: values[0],
                  user_id: values[1],
                  purpose: values[2],
                  expires_at: values[3],
                  consumed_at: null,
                });
              } else if (table === 'user_mfa_secrets') {
                Object.assign(row, { user_id: values[0], secret_base32: values[1] });
              } else {
                Object.assign(row, {
                  grant_id: values[0],
                  user_id: values[1],
                  email: values[2],
                  nonce_hash: values[3],
                  status: values[4] ?? 'CONSUMED',
                });
              }
              tables[table].push(row);
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'system_admin_memberships') {
              const row: Row = {
                membership_id: values[0],
                user_id: values[1],
                role: values[2],
                capabilities_json: typeof values[3] === 'string' && values[3].startsWith('[') ? values[3] : '[]',
                scope: typeof values[3] === 'string' && !values[3].startsWith('[')
                  ? values[3]
                  : typeof values[4] === 'string' && ['GLOBAL', 'STAGING', 'PRODUCTION'].includes(values[4])
                    ? values[4]
                    : 'GLOBAL',
                status: 'ACTIVE',
                granted_by: values[values.length - 1] ?? null,
                granted_at: new Date().toISOString(),
                expires_at: null,
                revoked_at: null,
              };
              if (!tables.system_admin_memberships.some((m) => m.membership_id === row.membership_id)) {
                tables.system_admin_memberships.push(row);
              }
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'admin_audit_events') {
              tables.admin_audit_events.push({
                event_id: values[0],
                occurred_at: values[1],
                actor_id: values[2],
                actor_role: values[3],
                capability: values[4],
                target_type: values[5],
                target_id: values[6],
                action: values[7],
                reason: values[8],
                outcome: values[9],
                request_id: values[10],
                safe_metadata_json: values[11],
                integrity_prev: values[12],
                integrity_hash: values[13],
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'account_profiles') {
              tables.account_profiles.push({
                user_id: values[0],
                display_name: values[1],
                locale: values[2],
                timezone: values[3],
                updated_at: new Date().toISOString(),
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'support_cases') {
              tables.support_cases.push({
                case_id: values[0],
                user_id: values[1],
                category: values[2],
                subject: values[3],
                sanitized_description: values[4],
                status: 'OPEN',
                priority: 'NORMAL',
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (table === 'support_messages') {
              tables.support_messages.push({
                message_id: values[0],
                case_id: values[1],
                sender_id: values[2],
                visibility: values[3],
                message_text_sanitized: values[4],
                created_at: new Date().toISOString(),
              });
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 1 } };
          }

          if (/^UPDATE/i.test(query)) {
            if (table === 'admin_audit_head') {
              const head = tables.admin_audit_head[0];
              if (!head) return { success: true, meta: { changes: 0 } };
              if (query.includes('last_integrity_hash IS NULL') && head.last_integrity_hash != null) {
                return { success: true, meta: { changes: 0 } };
              }
              if (query.includes('AND last_integrity_hash = ?') && head.last_integrity_hash !== values[2]) {
                return { success: true, meta: { changes: 0 } };
              }
              head.last_event_id = values[0];
              head.last_integrity_hash = values[1];
              head.updated_at = new Date().toISOString();
              return { success: true, meta: { changes: 1 } };
            }
            const whereIdx = query.toUpperCase().indexOf(' WHERE ');
            const where = whereIdx >= 0 ? query.slice(whereIdx + 7) : '';
            let changes = 0;
            for (const row of tables[table]) {
              if (matchesWhere(row, where, values.slice(-2))) {
                if (query.includes('revoked_at')) row.revoked_at = values[0];
                if (query.includes("status = 'REVOKED'")) row.status = 'REVOKED';
                if (query.includes('display_name')) {
                  row.display_name = values[0] ?? row.display_name;
                  row.locale = values[1] ?? row.locale;
                  row.timezone = values[2] ?? row.timezone;
                }
                if (query.includes('email_verified')) row.email_verified = 1;
                if (query.includes('mfa_enabled')) row.mfa_enabled = 1;
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }

          // SELECT via run().results fallback
          const whereIdx = query.toUpperCase().indexOf(' WHERE ');
          const where = whereIdx >= 0 ? query.slice(whereIdx + 7).split(/ORDER BY|LIMIT/i)[0] : '';
          const rows = tables[table].filter((row) => matchesWhere(row, where, values));
          return { success: true, results: rows };
        },
        async first<T>() {
          if (query.includes('SELECT 1 AS ready')) return { ready: 1 } as T;
          if (query.includes('COUNT(*)')) {
            const table = tableFromQuery(query) ?? 'users';
            const whereIdx = query.toUpperCase().indexOf(' WHERE ');
            const where = whereIdx >= 0 ? query.slice(whereIdx + 7).split(/ORDER BY|LIMIT/i)[0] : '';
            const rows = (tables[table] ?? []).filter((row) => matchesWhere(row, where, values));
            return { c: rows.length } as T;
          }
          if (query.includes('integrity_hash')) {
            const last = tables.admin_audit_events.at(-1);
            return (last ? { integrity_hash: last.integrity_hash } : null) as T | null;
          }
          const table = tableFromQuery(query);
          if (!table) return null;
          const whereIdx = query.toUpperCase().indexOf(' WHERE ');
          const where = whereIdx >= 0 ? query.slice(whereIdx + 7).split(/ORDER BY|LIMIT/i)[0] : '';
          const row = tables[table].find((item) => matchesWhere(item, where, values)) ?? null;
          if (row && query.includes('FROM users WHERE user_id')) {
            return {
              user_id: row.user_id,
              status: row.status,
              email: row.email,
              created_at: row.created_at,
              updated_at: row.updated_at,
              token_version: row.token_version ?? 1,
              email_verified: row.email_verified ?? 0,
              mfa_enabled: row.mfa_enabled ?? 0,
            } as T;
          }
          if (query.includes('FROM revoked_jtis')) {
            const jti = values[0];
            const expiresAt = values[1];
            const found = tables.revoked_jtis.find(
              (item) => item.jti === jti && String(item.expires_at) > String(expiresAt),
            );
            return (found ? { jti: found.jti } : null) as T | null;
          }
          if (query.includes('admin_audit_head')) {
            const head = tables.admin_audit_head[0];
            return (head
              ? { last_event_id: head.last_event_id, last_integrity_hash: head.last_integrity_hash }
              : null) as T | null;
          }
          return row as T | null;
        },
        async all<T>() {
          const table = tableFromQuery(query);
          if (!table) return { results: [] as T[] };
          const whereIdx = query.toUpperCase().indexOf(' WHERE ');
          const where = whereIdx >= 0 ? query.slice(whereIdx + 7).split(/ORDER BY|GROUP BY|LIMIT/i)[0] : '';
          let rows = tables[table].filter((row) => matchesWhere(row, where, values));
          const limitMatch = /LIMIT\s+\?/i.exec(query);
          const offsetMatch = /OFFSET\s+\?/i.exec(query);
          if (limitMatch && offsetMatch) {
            const limit = Number(values[values.length - 2]);
            const offset = Number(values[values.length - 1]);
            rows = rows.slice(offset, offset + limit);
          } else if (limitMatch) {
            const limit = Number(values[values.length - 1]);
            rows = rows.slice(0, limit);
          }
          return { results: rows as T[] };
        },
      };
      return api;
    },
    async batch(statements: Array<{ run(): Promise<{ success: boolean; meta?: { changes?: number }; results?: unknown[] }> }>) {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.run());
      }
      return results;
    },
  };
}

function signedToken(privatePem: string, sub: string, email: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub,
      email,
      iat: now,
      exp: now + 3600,
      iss: 'avapardaz-platform',
      aud: 'avapardaz-api',
      jti: crypto.randomUUID(),
      tokenVersion: 1,
      keyVersion: 1,
    }),
  ).toString('base64url');
  const input = `${header}.${payload}`;
  return `${input}.${crypto.sign(null, Buffer.from(input), crypto.createPrivateKey(privatePem)).toString('base64url')}`;
}

function makeEnv(db = createMemoryDb()): { env: Env; db: ReturnType<typeof createMemoryDb>; privatePem: string } {
  const pair = crypto.generateKeyPairSync('ed25519');
  const privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const env: Env = {
    DB: db as unknown as Env['DB'],
    AUTH_RATE_LIMITER: { async limit() { return { success: true }; } },
    USAGE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ERROR_RATE_LIMITER: { async limit() { return { success: true }; } },
    LICENSE_RATE_LIMITER: { async limit() { return { success: true }; } },
    ED25519_PRIVATE_KEY_PEM: privatePem,
    ED25519_PUBLIC_KEY_PEM: publicPem,
    ED25519_KEY_ID: 'test-ed25519-v1',
    ED25519_KEY_VERSION: '1',
    SYSTEM_ADMIN_BOOTSTRAP_EMAILS: 'admin@example.com',
    ENVIRONMENT: 'staging',
  };
  return { env, db, privatePem };
}

function seedVerifiedSuperAdmin(db: ReturnType<typeof createMemoryDb>, userId = 'usr_admin', email = 'admin@example.com') {
  db.tables.users.push({
    user_id: userId,
    email,
    password_hash: 'x',
    status: 'ACTIVE',
    email_verified: 1,
    token_version: 1,
    mfa_enabled: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  db.tables.system_admin_memberships.push({
    membership_id: `sam_${userId}`,
    user_id: userId,
    role: 'SUPER_ADMIN',
    capabilities_json: '[]',
    scope: 'STAGING',
    status: 'ACTIVE',
    granted_by: userId,
    granted_at: new Date().toISOString(),
    expires_at: null,
    revoked_at: null,
  });
}

test('account overview requires auth and returns self-scoped payload', async () => {
  const { env, db, privatePem } = makeEnv();
  db.tables.users.push({
    user_id: 'usr_1',
    email: 'user@example.com',
    password_hash: 'x',
    status: 'ACTIVE',
    email_verified: 1,
    token_version: 1,
    mfa_enabled: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const unauthorized = await worker.fetch(
    new Request('https://worker.test/api/v1/account/overview'),
    env,
  );
  assert.equal(unauthorized.status, 401);

  const token = signedToken(privatePem, 'usr_1', 'user@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/account/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { data: { identity: { userId: string } } };
  assert.equal(body.data.identity.userId, 'usr_1');
});

test('ordinary user is denied admin overview (TST-002)', async () => {
  const { env, db, privatePem } = makeEnv();
  db.tables.users.push({
    user_id: 'usr_user',
    email: 'user@example.com',
    password_hash: 'x',
    status: 'ACTIVE',
    email_verified: 1,
    token_version: 1,
    mfa_enabled: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const token = signedToken(privatePem, 'usr_user', 'user@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 403);
});

test('T-ADM-001: allowlist email without membership cannot auto-bootstrap via GET', async () => {
  const { env, db, privatePem } = makeEnv();
  db.tables.users.push({
    user_id: 'usr_admin',
    email: 'admin@example.com',
    password_hash: 'x',
    status: 'ACTIVE',
    email_verified: 1,
    token_version: 1,
    mfa_enabled: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 403);
  assert.equal(db.tables.system_admin_memberships.length, 0);
});

test('verified MFA super admin can read admin overview', async () => {
  const { env, db, privatePem } = makeEnv();
  seedVerifiedSuperAdmin(db);
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as { data: { environment: string; roles: string[] } };
  assert.equal(body.data.environment, 'STAGING');
  assert.ok(body.data.roles.includes('SUPER_ADMIN'));
});

test('T-ADM-002: unverified super admin membership is gated', async () => {
  const { env, db, privatePem } = makeEnv();
  seedVerifiedSuperAdmin(db);
  db.tables.users[0].email_verified = 0;
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 403);
  const body = await response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'EMAIL_VERIFICATION_REQUIRED');
});

test('T-ADM-007: super admin without MFA is denied', async () => {
  const { env, db, privatePem } = makeEnv();
  seedVerifiedSuperAdmin(db);
  db.tables.users[0].mfa_enabled = 0;
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 403);
  const body = await response.json() as { error: { code: string } };
  assert.equal(body.error.code, 'MFA_REQUIRED');
});

test('infrastructure health is read-only and marks missing services unavailable', async () => {
  const { env, db, privatePem } = makeEnv();
  seedVerifiedSuperAdmin(db);
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/infrastructure/health', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env,
  );
  assert.equal(response.status, 200);
  const body = await response.json() as {
    data: { r2: string; controls: { deploy: boolean } };
  };
  assert.equal(body.data.r2, 'NOT_PROVISIONED');
  assert.equal(body.data.controls.deploy, false);
});

test('grant create rejects missing/invalid scope (no GLOBAL coercion)', async () => {
  const { env, db, privatePem } = makeEnv();
  seedVerifiedSuperAdmin(db);
  const token = signedToken(privatePem, 'usr_admin', 'admin@example.com');
  const response = await worker.fetch(
    new Request('https://worker.test/api/v1/admin/access/grant-requests', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId: 'usr_target',
        proposedRole: 'ANALYST',
        action: 'GRANT',
        reason: 'need analyst access',
      }),
    }),
    env,
  );
  assert.equal(response.status, 400);
});
