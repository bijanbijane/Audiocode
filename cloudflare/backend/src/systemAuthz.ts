export type SystemRole =
  | 'SUPER_ADMIN'
  | 'PLATFORM_ADMIN'
  | 'SUPPORT_ADMIN'
  | 'BILLING_ADMIN'
  | 'SECURITY_ADMIN'
  | 'ANALYST'
  | 'OPERATIONS_ADMIN';

export type SystemCapability =
  | 'dashboard.read'
  | 'users.read'
  | 'users.activity.read'
  | 'devices.admin.read'
  | 'billing.read'
  | 'billing.events.read'
  | 'analytics.read'
  | 'ops.shahab.read'
  | 'infrastructure.read'
  | 'security.read'
  | 'security.sessions.read'
  | 'system_admin.grants.read'
  | 'system_admin.grants.request'
  | 'system_admin.grants.approve'
  | 'system_admin.grants.revoke'
  | 'audit.read'
  | 'support.read'
  | 'support.assign'
  | 'support.notes.write'
  | 'incidents.read'
  | 'incidents.manage';

const ROLE_CAPABILITIES: Record<SystemRole, readonly SystemCapability[]> = {
  SUPER_ADMIN: [
    'dashboard.read',
    'users.read',
    'users.activity.read',
    'devices.admin.read',
    'billing.read',
    'billing.events.read',
    'analytics.read',
    'ops.shahab.read',
    'infrastructure.read',
    'security.read',
    'security.sessions.read',
    'system_admin.grants.read',
    'system_admin.grants.request',
    'system_admin.grants.approve',
    'system_admin.grants.revoke',
    'audit.read',
    'support.read',
    'support.assign',
    'support.notes.write',
    'incidents.read',
    'incidents.manage',
  ],
  PLATFORM_ADMIN: [
    'dashboard.read',
    'users.read',
    'users.activity.read',
    'devices.admin.read',
    'billing.read',
    'analytics.read',
    'infrastructure.read',
    'support.read',
    'support.assign',
    'incidents.read',
    'audit.read',
  ],
  SUPPORT_ADMIN: [
    'dashboard.read',
    'users.read',
    'users.activity.read',
    'devices.admin.read',
    'support.read',
    'support.assign',
    'support.notes.write',
  ],
  BILLING_ADMIN: ['dashboard.read', 'users.read', 'billing.read', 'billing.events.read'],
  SECURITY_ADMIN: [
    'dashboard.read',
    'users.read',
    'security.read',
    'security.sessions.read',
    'system_admin.grants.read',
    'system_admin.grants.request',
    'system_admin.grants.approve',
    'system_admin.grants.revoke',
    'audit.read',
    'incidents.read',
    'incidents.manage',
  ],
  ANALYST: ['dashboard.read', 'analytics.read', 'billing.read'],
  OPERATIONS_ADMIN: [
    'dashboard.read',
    'ops.shahab.read',
    'infrastructure.read',
    'incidents.read',
    'incidents.manage',
  ],
};

export interface AdminPrincipal {
  readonly userId: string;
  readonly email: string;
  readonly roles: readonly SystemRole[];
  readonly capabilities: ReadonlySet<SystemCapability>;
  readonly membershipIds: readonly string[];
}

interface MembershipRow {
  readonly membership_id: string;
  readonly role: SystemRole;
  readonly capabilities_json: string;
  readonly status: string;
  readonly expires_at: string | null;
}

export interface D1Like {
  prepare(query: string): {
    bind(...values: unknown[]): {
      run(): Promise<{ success: boolean; meta?: { changes?: number }; results?: unknown[] }>;
      first<T = unknown>(): Promise<T | null>;
      all?<T = unknown>(): Promise<{ results: T[] }>;
    };
  };
}

function parseExtraCapabilities(raw: string): SystemCapability[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SystemCapability => typeof item === 'string');
  } catch {
    return [];
  }
}

export function bootstrapEmails(raw: string | undefined): Set<string> {
  if (!raw?.trim()) return new Set();
  return new Set(
    raw
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
}

export async function resolveAdminPrincipal(
  db: D1Like,
  identity: { userId: string; email: string },
  bootstrapRaw?: string,
): Promise<AdminPrincipal | null> {
  const nowIso = new Date().toISOString();
  const statement = db.prepare(
    `SELECT membership_id, role, capabilities_json, status, expires_at
     FROM system_admin_memberships
     WHERE user_id = ? AND status = 'ACTIVE'
       AND (expires_at IS NULL OR expires_at > ?)`,
  );
  const bound = statement.bind(identity.userId, nowIso);
  let rows: MembershipRow[] = [];
  if (typeof bound.all === 'function') {
    rows = (await bound.all<MembershipRow>()).results;
  } else {
    // Minimal D1 mock/fallback: first() is insufficient; use run().results when present.
    const ran = await bound.run();
    rows = (ran.results as MembershipRow[] | undefined) ?? [];
  }

  const emails = bootstrapEmails(bootstrapRaw);
  if (rows.length === 0 && emails.has(identity.email.toLowerCase())) {
    const membershipId = `sam_bootstrap_${identity.userId}`;
    await db
      .prepare(
        `INSERT INTO system_admin_memberships
          (membership_id, user_id, role, capabilities_json, scope, status, granted_by, granted_at)
         VALUES (?, ?, 'SUPER_ADMIN', '[]', 'GLOBAL', 'ACTIVE', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(membership_id) DO NOTHING`,
      )
      .bind(membershipId, identity.userId, identity.userId)
      .run();
    rows = [
      {
        membership_id: membershipId,
        role: 'SUPER_ADMIN',
        capabilities_json: '[]',
        status: 'ACTIVE',
        expires_at: null,
      },
    ];
  }

  if (rows.length === 0) return null;

  const roles = [...new Set(rows.map((row) => row.role))];
  const capabilities = new Set<SystemCapability>();
  for (const role of roles) {
    for (const capability of ROLE_CAPABILITIES[role] ?? []) capabilities.add(capability);
  }
  for (const row of rows) {
    for (const capability of parseExtraCapabilities(row.capabilities_json)) capabilities.add(capability);
  }

  return {
    userId: identity.userId,
    email: identity.email,
    roles,
    capabilities,
    membershipIds: rows.map((row) => row.membership_id),
  };
}

export function hasCapability(principal: AdminPrincipal, capability: SystemCapability): boolean {
  return principal.capabilities.has(capability);
}
