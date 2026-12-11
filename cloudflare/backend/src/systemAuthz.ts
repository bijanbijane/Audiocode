export type SystemRole =
  | 'SUPER_ADMIN'
  | 'PLATFORM_ADMIN'
  | 'SUPPORT_ADMIN'
  | 'BILLING_ADMIN'
  | 'SECURITY_ADMIN'
  | 'ANALYST'
  | 'OPERATIONS_ADMIN';

export type SystemScope = 'GLOBAL' | 'STAGING' | 'PRODUCTION';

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
  readonly scopes: readonly SystemScope[];
  readonly capabilities: ReadonlySet<SystemCapability>;
  readonly membershipIds: readonly string[];
  readonly emailVerified: boolean;
  readonly mfaEnabled: boolean;
}

interface MembershipRow {
  readonly membership_id: string;
  readonly role: SystemRole;
  readonly scope: SystemScope;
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
  batch?(statements: unknown[]): Promise<unknown[]>;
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

export function parseScope(raw: unknown): SystemScope | null {
  if (raw === 'GLOBAL' || raw === 'STAGING' || raw === 'PRODUCTION') return raw;
  return null;
}

export function workerEnvironment(raw: string | undefined): 'staging' | 'production' | 'unknown' {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'staging') return 'staging';
  if (value === 'production') return 'production';
  return 'unknown';
}

export function scopeAppliesToEnvironment(scope: SystemScope, environment: 'staging' | 'production' | 'unknown'): boolean {
  if (environment === 'unknown') return false;
  if (scope === 'GLOBAL') return true;
  if (scope === 'STAGING') return environment === 'staging';
  if (scope === 'PRODUCTION') return environment === 'production';
  return false;
}

/** Read-only admin principal resolution. Never creates memberships (AUD-ADM-001). */
export async function resolveAdminPrincipal(
  db: D1Like,
  identity: {
    userId: string;
    email: string;
    emailVerified?: boolean;
    mfaEnabled?: boolean;
  },
  options?: { environment?: string },
): Promise<AdminPrincipal | null> {
  const environment = workerEnvironment(options?.environment);
  const nowIso = new Date().toISOString();
  const statement = db.prepare(
    `SELECT membership_id, role, scope, capabilities_json, status, expires_at
     FROM system_admin_memberships
     WHERE user_id = ? AND status = 'ACTIVE'
       AND (expires_at IS NULL OR expires_at > ?)`,
  );
  const bound = statement.bind(identity.userId, nowIso);
  let rows: MembershipRow[] = [];
  if (typeof bound.all === 'function') {
    rows = (await bound.all<MembershipRow>()).results;
  } else {
    const ran = await bound.run();
    rows = (ran.results as MembershipRow[] | undefined) ?? [];
  }

  rows = rows.filter((row) => {
    const scope = parseScope(row.scope) ?? 'GLOBAL';
    return scopeAppliesToEnvironment(scope, environment);
  });

  if (rows.length === 0) return null;

  const roles = [...new Set(rows.map((row) => row.role))];
  const scopes = [...new Set(rows.map((row) => parseScope(row.scope) ?? 'GLOBAL'))];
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
    scopes,
    capabilities,
    membershipIds: rows.map((row) => row.membership_id),
    emailVerified: Boolean(identity.emailVerified),
    mfaEnabled: Boolean(identity.mfaEnabled),
  };
}

export function hasCapability(principal: AdminPrincipal, capability: SystemCapability): boolean {
  return principal.capabilities.has(capability);
}

export function isSuperAdmin(principal: AdminPrincipal): boolean {
  return principal.roles.includes('SUPER_ADMIN');
}
