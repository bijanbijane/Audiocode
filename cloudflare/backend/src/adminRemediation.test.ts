import test from 'node:test';
import assert from 'node:assert/strict';
import { appendAdminAudit, verifyAdminAuditChain } from './adminAudit';
import { generateTotpCode, generateTotpSecret, verifyTotpCode } from './totp';
import {
  parseScope,
  resolveAdminPrincipal,
  scopeAppliesToEnvironment,
} from './systemAuthz';

function memoryDb() {
  const tables: Record<string, Record<string, unknown>[]> = {
    system_admin_memberships: [],
    admin_audit_events: [],
    admin_audit_head: [{ singleton: 1, last_event_id: null, last_integrity_hash: null }],
  };
  const api = {
    prepare(query: string) {
      let values: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args;
          return stmt;
        },
        async run() {
          if (/INSERT INTO admin_audit_events/i.test(query)) {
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
          if (/UPDATE admin_audit_head/i.test(query)) {
            const head = tables.admin_audit_head[0];
            if (query.includes('last_integrity_hash IS NULL') && head.last_integrity_hash != null) {
              return { success: true, meta: { changes: 0 } };
            }
            if (query.includes('AND last_integrity_hash = ?') && head.last_integrity_hash !== values[2]) {
              return { success: true, meta: { changes: 0 } };
            }
            head.last_event_id = values[0];
            head.last_integrity_hash = values[1];
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 1 } };
        },
        async first<T>() {
          if (/admin_audit_head/i.test(query)) {
            const head = tables.admin_audit_head[0];
            return {
              last_event_id: head.last_event_id,
              last_integrity_hash: head.last_integrity_hash,
            } as T;
          }
          return null;
        },
        async all<T>() {
          if (/FROM system_admin_memberships/i.test(query)) {
            return { results: tables.system_admin_memberships as T[] };
          }
          if (/FROM admin_audit_events/i.test(query)) {
            return { results: tables.admin_audit_events as T[] };
          }
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
    tables,
  };
  return api;
}

test('scope enum parsing never coerces invalid to GLOBAL', () => {
  assert.equal(parseScope('GLOBAL'), 'GLOBAL');
  assert.equal(parseScope('STAGING'), 'STAGING');
  assert.equal(parseScope(undefined), null);
  assert.equal(parseScope('global'), null);
  assert.equal(scopeAppliesToEnvironment('PRODUCTION', 'staging'), false);
  assert.equal(scopeAppliesToEnvironment('STAGING', 'staging'), true);
});

test('resolveAdminPrincipal is read-only and filters by environment', async () => {
  const db = memoryDb();
  db.tables.system_admin_memberships.push({
    membership_id: 'sam_1',
    role: 'SUPER_ADMIN',
    scope: 'PRODUCTION',
    capabilities_json: '[]',
    status: 'ACTIVE',
    expires_at: null,
  });
  const denied = await resolveAdminPrincipal(
    db,
    { userId: 'usr_1', email: 'a@b.c', emailVerified: true, mfaEnabled: true },
    { environment: 'staging' },
  );
  assert.equal(denied, null);

  db.tables.system_admin_memberships[0].scope = 'STAGING';
  const allowed = await resolveAdminPrincipal(
    db,
    { userId: 'usr_1', email: 'a@b.c', emailVerified: true, mfaEnabled: true },
    { environment: 'staging' },
  );
  assert.ok(allowed);
  assert.deepEqual([...allowed!.roles], ['SUPER_ADMIN']);
});

test('audit hash chain verifies after append', async () => {
  const db = memoryDb();
  const first = await appendAdminAudit(db, {
    actorId: 'usr_1',
    actorRole: 'SUPER_ADMIN',
    capability: 'audit.read',
    targetType: 'test',
    targetId: 't1',
    action: 'WRITE',
    outcome: 'SUCCESS',
    requestId: 'req_1',
  });
  assert.ok(!('error' in first));
  const second = await appendAdminAudit(db, {
    actorId: 'usr_1',
    actorRole: 'SUPER_ADMIN',
    capability: 'audit.read',
    targetType: 'test',
    targetId: 't2',
    action: 'WRITE',
    outcome: 'SUCCESS',
    requestId: 'req_2',
  });
  assert.ok(!('error' in second));
  const verified = await verifyAdminAuditChain(db);
  assert.equal(verified.ok, true);
  if (verified.ok) assert.equal(verified.checked, 2);
});

test('TOTP generate/verify roundtrip', () => {
  const secret = generateTotpSecret();
  const code = generateTotpCode(secret);
  assert.equal(verifyTotpCode(secret, code), true);
  assert.equal(verifyTotpCode(secret, '000000'), false);
});
