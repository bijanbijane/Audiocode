import {
  decodeCursor,
  encodeCursor,
  errorEnvelope,
  pageEnvelope,
  parseLimit,
  requestIdFrom,
  successEnvelope,
} from './httpEnvelope';
import {
  appendAdminAudit,
  prepareAdminAuditInsert,
  prepareAuditHeadUpdate,
  verifyAdminAuditChain,
} from './adminAudit';
import { consumeMfaStepUp, readStepUpToken } from './mfaGate';
import {
  hasCapability,
  isSuperAdmin,
  parseScope,
  resolveAdminPrincipal,
  type AdminPrincipal,
  type SystemCapability,
  type SystemRole,
} from './systemAuthz';

export interface PanelsEnv {
  readonly DB: {
    prepare(query: string): {
      bind(...values: unknown[]): {
        run(): Promise<{ success: boolean; meta?: { changes?: number }; results?: unknown[] }>;
        first<T = unknown>(): Promise<T | null>;
        all?<T = unknown>(): Promise<{ results: T[] }>;
      };
    };
    batch?(statements: unknown[]): Promise<Array<{ success?: boolean; meta?: { changes?: number } }>>;
  };
  readonly SYSTEM_ADMIN_BOOTSTRAP_EMAILS?: string;
  readonly ENVIRONMENT?: string;
}

export type AuthPrincipal = {
  readonly sub: string;
  readonly email: string;
  readonly jti: string;
  readonly emailVerified?: boolean;
  readonly mfaEnabled?: boolean;
};

const VALID_ROLES = new Set<SystemRole>([
  'SUPER_ADMIN',
  'PLATFORM_ADMIN',
  'SUPPORT_ADMIN',
  'BILLING_ADMIN',
  'SECURITY_ADMIN',
  'ANALYST',
  'OPERATIONS_ADMIN',
]);

const INCIDENT_TRANSITIONS: Record<string, readonly string[]> = {
  OPEN: ['ACKNOWLEDGED', 'MITIGATING', 'RESOLVED', 'CLOSED'],
  ACKNOWLEDGED: ['MITIGATING', 'RESOLVED', 'CLOSED'],
  MITIGATING: ['RESOLVED', 'CLOSED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
};

async function queryAll<T>(
  db: PanelsEnv['DB'],
  sql: string,
  ...values: unknown[]
): Promise<T[]> {
  const bound = db.prepare(sql).bind(...values);
  if (typeof bound.all === 'function') {
    return (await bound.all<T>()).results;
  }
  const ran = await bound.run();
  return ((ran.results as T[] | undefined) ?? []) as T[];
}

function sanitizeSupportText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/bearer\s+[a-z0-9._-]+/i.test(trimmed)) return null;
  if (/password\s*[:=]/i.test(trimmed)) return null;
  if (/(\/Users\/|\\\\|OPFS:|indexeddb:)/i.test(trimmed)) return null;
  return trimmed.slice(0, 4000);
}

async function requireAdmin(
  env: PanelsEnv,
  principal: AuthPrincipal,
  capability: SystemCapability,
  requestId: string,
): Promise<AdminPrincipal | Response> {
  if (!principal.emailVerified) {
    return errorEnvelope('EMAIL_VERIFICATION_REQUIRED', 403, requestId, {
      message: 'Verified email required for Admin APIs.',
    });
  }
  const admin = await resolveAdminPrincipal(
    env.DB,
    {
      userId: principal.sub,
      email: principal.email,
      emailVerified: principal.emailVerified,
      mfaEnabled: principal.mfaEnabled,
    },
    { environment: env.ENVIRONMENT },
  );
  if (!admin) {
    await appendAdminAudit(env.DB, {
      actorId: principal.sub,
      actorRole: null,
      capability,
      targetType: 'admin_api',
      targetId: null,
      action: 'ACCESS',
      outcome: 'DENIED',
      requestId,
    });
    return errorEnvelope('PERMISSION_DENIED', 403, requestId, {
      message: 'System administrator grant required.',
    });
  }
  if (isSuperAdmin(admin) && !admin.mfaEnabled) {
    return errorEnvelope('MFA_REQUIRED', 403, requestId, {
      message: 'SUPER_ADMIN must enroll MFA before Admin API access.',
    });
  }
  if (!hasCapability(admin, capability)) {
    await appendAdminAudit(env.DB, {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability,
      targetType: 'admin_api',
      targetId: null,
      action: 'ACCESS',
      outcome: 'DENIED',
      requestId,
    });
    return errorEnvelope('PERMISSION_DENIED', 403, requestId, {
      message: 'Missing required capability.',
    });
  }
  return admin;
}

type RunnableStatement = {
  run(): Promise<{ success: boolean; meta?: { changes?: number }; results?: unknown[] }>;
};

async function runMutationWithAudit(
  env: PanelsEnv,
  domainStatements: RunnableStatement[],
  auditEvent: Parameters<typeof appendAdminAudit>[1],
): Promise<{ eventId: string } | { error: 'AUDIT_WRITE_FAILED' | 'MUTATION_FAILED' }> {
  const prepared = await prepareAdminAuditInsert(env.DB, auditEvent);
  if ('error' in prepared) return prepared;
  const headUpdate = prepareAuditHeadUpdate(env.DB, prepared);
  try {
    if (typeof env.DB.batch === 'function') {
      const results = await env.DB.batch([...domainStatements, prepared.statement, headUpdate]);
      for (const result of results) {
        if (result?.success === false) return { error: 'MUTATION_FAILED' };
      }
      const headResult = results[results.length - 1];
      if ((headResult?.meta?.changes ?? 1) < 1) return { error: 'AUDIT_WRITE_FAILED' };
      return { eventId: prepared.eventId };
    }
    for (const statement of domainStatements) {
      const result = await statement.run();
      if (!result.success) return { error: 'MUTATION_FAILED' };
    }
    const insertResult = await prepared.statement.run();
    if (!insertResult.success) return { error: 'AUDIT_WRITE_FAILED' };
    const headResult = await headUpdate.run();
    if (!headResult.success || (headResult.meta?.changes ?? 0) < 1) {
      return { error: 'AUDIT_WRITE_FAILED' };
    }
    return { eventId: prepared.eventId };
  } catch {
    return { error: 'MUTATION_FAILED' };
  }
}

async function handleAccount(
  request: Request,
  env: PanelsEnv,
  principal: AuthPrincipal,
  path: string,
): Promise<Response> {
  const requestId = requestIdFrom(request);
  const url = new URL(request.url);

  if (request.method === 'GET' && path === '/api/v1/account/overview') {
    const user = await env.DB.prepare(
      `SELECT user_id, email, status, created_at FROM users WHERE user_id = ? LIMIT 1`,
    )
      .bind(principal.sub)
      .first<{ user_id: string; email: string; status: string; created_at: string }>();
    if (!user) return errorEnvelope('ACCOUNT_NOT_FOUND', 404, requestId);
    const subscription = await env.DB.prepare(
      `SELECT subscription_id, plan_tier, status, current_period_start, current_period_end
       FROM subscriptions WHERE user_id = ? ORDER BY current_period_end DESC LIMIT 1`,
    )
      .bind(principal.sub)
      .first<Record<string, unknown>>();
    const deviceCount = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM device_seats WHERE user_id = ? AND revoked_at IS NULL`,
    )
      .bind(principal.sub)
      .first<{ c: number }>();
    const usage = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM usage_events WHERE user_id = ? AND created_at >= datetime('now', '-30 days')`,
    )
      .bind(principal.sub)
      .first<{ c: number }>();
    return successEnvelope(
      {
        identity: { userId: user.user_id, email: user.email, status: user.status, createdAt: user.created_at },
        subscription: subscription ?? null,
        devicesActive: deviceCount?.c ?? 0,
        usageEventsLast30Days: usage?.c ?? 0,
        localWorkspace: {
          projectsRemainLocal: true,
          cloudLibrary: false,
          primaryCtaRoute: '/projects',
        },
      },
      requestId,
    );
  }

  if (request.method === 'GET' && path === '/api/v1/account/profile') {
    const user = await env.DB.prepare(
      `SELECT user_id, email, status, created_at, updated_at FROM users WHERE user_id = ? LIMIT 1`,
    )
      .bind(principal.sub)
      .first<Record<string, unknown>>();
    if (!user) return errorEnvelope('ACCOUNT_NOT_FOUND', 404, requestId);
    const profile = await env.DB.prepare(
      `SELECT display_name, locale, timezone, updated_at FROM account_profiles WHERE user_id = ? LIMIT 1`,
    )
      .bind(principal.sub)
      .first<Record<string, unknown>>();
    return successEnvelope(
      {
        userId: user.user_id,
        email: user.email,
        status: user.status,
        createdAt: user.created_at,
        displayName: profile?.display_name ?? null,
        locale: profile?.locale ?? 'fa',
        timezone: profile?.timezone ?? 'Asia/Tehran',
        profileUpdatedAt: profile?.updated_at ?? null,
      },
      requestId,
    );
  }

  if (request.method === 'PATCH' && path === '/api/v1/account/profile') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    const allowed = new Set(['displayName', 'locale', 'timezone']);
    if (Object.keys(body).some((key) => !allowed.has(key))) {
      return errorEnvelope('UNKNOWN_PROPERTIES', 400, requestId);
    }
    const displayName =
      body.displayName === undefined
        ? undefined
        : typeof body.displayName === 'string' && body.displayName.trim().length <= 128
          ? body.displayName.trim() || null
          : null;
    if (body.displayName !== undefined && displayName === null && body.displayName !== null) {
      return errorEnvelope('INVALID_DISPLAY_NAME', 400, requestId);
    }
    const locale =
      body.locale === undefined
        ? undefined
        : body.locale === 'fa' || body.locale === 'en'
          ? body.locale
          : null;
    if (body.locale !== undefined && locale === null) return errorEnvelope('INVALID_LOCALE', 400, requestId);
    const timezone =
      body.timezone === undefined
        ? undefined
        : typeof body.timezone === 'string' && body.timezone.length <= 64
          ? body.timezone
          : null;
    if (body.timezone !== undefined && timezone === null) {
      return errorEnvelope('INVALID_TIMEZONE', 400, requestId);
    }
    const existing = await env.DB.prepare(`SELECT user_id FROM account_profiles WHERE user_id = ?`)
      .bind(principal.sub)
      .first<{ user_id: string }>();
    if (!existing) {
      await env.DB.prepare(
        `INSERT INTO account_profiles (user_id, display_name, locale, timezone, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      )
        .bind(principal.sub, displayName ?? null, locale ?? 'fa', timezone ?? 'Asia/Tehran')
        .run();
    } else {
      await env.DB.prepare(
        `UPDATE account_profiles SET
          display_name = COALESCE(?, display_name),
          locale = COALESCE(?, locale),
          timezone = COALESCE(?, timezone),
          updated_at = CURRENT_TIMESTAMP
         WHERE user_id = ?`,
      )
        .bind(displayName ?? null, locale ?? null, timezone ?? null, principal.sub)
        .run();
    }
    await appendAdminAudit(env.DB, {
      actorId: principal.sub,
      actorRole: 'USER',
      capability: 'profile:self:write',
      targetType: 'account_profile',
      targetId: principal.sub,
      action: 'UPDATE',
      outcome: 'SUCCESS',
      requestId,
    });
    return successEnvelope({ updated: true }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/account/usage') {
    const cursor = decodeCursor(url.searchParams.get('cursor'));
    if (!cursor) return errorEnvelope('INVALID_CURSOR', 400, requestId);
    const limit = parseLimit(url.searchParams.get('limit'));
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT event_id, event_type, quantity, duration_ms, app_version, platform, created_at
       FROM usage_events WHERE user_id = ?
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      principal.sub,
      limit + 1,
      cursor.offset,
    );
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const aggregates = await queryAll<{ event_type: string; total_quantity: number }>(
      env.DB,
      `SELECT event_type, SUM(quantity) AS total_quantity FROM usage_events
       WHERE user_id = ? GROUP BY event_type`,
      principal.sub,
    );
    return pageEnvelope(
      { events: pageRows, aggregates },
      {
        nextCursor: hasMore ? encodeCursor(cursor.offset + limit) : null,
        hasMore,
        limit,
      },
      requestId,
    );
  }

  if (request.method === 'GET' && path === '/api/v1/account/subscription') {
    const subscription = await env.DB.prepare(
      `SELECT subscription_id, plan_tier, status, current_period_start, current_period_end, created_at
       FROM subscriptions WHERE user_id = ? ORDER BY current_period_end DESC LIMIT 1`,
    )
      .bind(principal.sub)
      .first<Record<string, unknown>>();
    return successEnvelope(
      {
        subscription: subscription ?? null,
        checkoutEnabled: false,
        note: 'Billing mutations require an approved provider adapter.',
      },
      requestId,
      { freshness: subscription ? 'FRESH' : 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/account/orders') {
    const cursor = decodeCursor(url.searchParams.get('cursor'));
    if (!cursor) return errorEnvelope('INVALID_CURSOR', 400, requestId);
    const limit = parseLimit(url.searchParams.get('limit'));
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT order_id, provider, plan_tier, amount_minor_units, currency, status, created_at, updated_at
       FROM payment_orders WHERE user_id = ?
       ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      principal.sub,
      limit + 1,
      cursor.offset,
    );
    const hasMore = rows.length > limit;
    return pageEnvelope(
      hasMore ? rows.slice(0, limit) : rows,
      {
        nextCursor: hasMore ? encodeCursor(cursor.offset + limit) : null,
        hasMore,
        limit,
      },
      requestId,
    );
  }

  if (request.method === 'GET' && path === '/api/v1/account/devices') {
    const seats = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT device_fingerprint_hash, created_at, last_seen_at, revoked_at
       FROM device_seats WHERE user_id = ? ORDER BY last_seen_at DESC`,
      principal.sub,
    );
    const leases = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT lease_id, device_fingerprint_hash, issued_at, expires_at, revoked_at
       FROM offline_license_leases WHERE user_id = ? ORDER BY issued_at DESC LIMIT 100`,
      principal.sub,
    );
    return successEnvelope(
      {
        devices: seats.map((seat) => ({
          deviceId: seat.device_fingerprint_hash,
          createdAt: seat.created_at,
          lastSeenAt: seat.last_seen_at,
          revokedAt: seat.revoked_at,
          fingerprintPreview: typeof seat.device_fingerprint_hash === 'string'
            ? `${String(seat.device_fingerprint_hash).slice(0, 8)}…`
            : null,
        })),
        leases: leases.map((lease) => ({
          leaseId: lease.lease_id,
          deviceId: lease.device_fingerprint_hash,
          issuedAt: lease.issued_at,
          expiresAt: lease.expires_at,
          revokedAt: lease.revoked_at,
        })),
      },
      requestId,
    );
  }

  const revokeMatch = path.match(/^\/api\/v1\/account\/devices\/([^/]+)\/revoke$/);
  if (request.method === 'POST' && revokeMatch) {
    const deviceId = decodeURIComponent(revokeMatch[1]);
    if (!/^[a-f0-9]{64}$/i.test(deviceId)) return errorEnvelope('INVALID_DEVICE_ID', 400, requestId);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const idempotencyKey =
      (typeof body.idempotencyKey === 'string' && body.idempotencyKey) ||
      request.headers.get('Idempotency-Key') ||
      '';
    if (!idempotencyKey || idempotencyKey.length > 128) {
      return errorEnvelope('IDEMPOTENCY_KEY_REQUIRED', 400, requestId);
    }
    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE device_seats SET revoked_at = COALESCE(revoked_at, ?)
       WHERE user_id = ? AND device_fingerprint_hash = ?`,
    )
      .bind(now, principal.sub, deviceId.toLowerCase())
      .run();
    await env.DB.prepare(
      `UPDATE offline_license_leases SET revoked_at = COALESCE(revoked_at, ?)
       WHERE user_id = ? AND device_fingerprint_hash = ? AND revoked_at IS NULL`,
    )
      .bind(now, principal.sub, deviceId.toLowerCase())
      .run();
    const audit = await appendAdminAudit(env.DB, {
      actorId: principal.sub,
      actorRole: 'USER',
      capability: 'devices:self:revoke',
      targetType: 'device_seat',
      targetId: deviceId.toLowerCase(),
      action: 'REVOKE',
      outcome: 'SUCCESS',
      requestId,
      safeMetadata: { idempotencyKey },
    });
    if ('error' in audit) return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
    return successEnvelope({ revoked: true, revokedAt: now, deviceId: deviceId.toLowerCase() }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/account/security') {
    const user = await env.DB.prepare(`SELECT status, updated_at FROM users WHERE user_id = ?`)
      .bind(principal.sub)
      .first<{ status: string; updated_at: string }>();
    return successEnvelope(
      {
        status: user?.status ?? 'UNKNOWN',
        passwordChangeSupported: true,
        mfa: { status: 'UNAVAILABLE', enrollmentSupported: false },
        sessions: { status: 'UNAVAILABLE', reason: 'No durable session store beyond JWT jti revocation.' },
        updatedAt: user?.updated_at ?? null,
      },
      requestId,
      { freshness: 'UNAVAILABLE' },
    );
  }

  if (request.method === 'POST' && path === '/api/v1/account/password/change') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.currentPassword !== 'string' || typeof body.newPassword !== 'string') {
      return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    }
    if (body.newPassword.length < 10 || body.newPassword.length > 1024) {
      return errorEnvelope('WEAK_PASSWORD', 400, requestId);
    }
    return errorEnvelope('PASSWORD_CHANGE_REQUIRES_RUNTIME_HOOK', 501, requestId, {
      message: 'Password change is wired through the Worker auth module in a follow-up binding.',
    });
  }

  if (
    (request.method === 'POST' && path === '/api/v1/account/mfa/challenge') ||
    (request.method === 'POST' && path === '/api/v1/account/mfa/verify')
  ) {
    return errorEnvelope('MFA_UNAVAILABLE', 503, requestId, {
      message: 'MFA provider is not configured on Cloudflare Staging.',
      retryable: false,
    });
  }

  if (request.method === 'GET' && path === '/api/v1/account/notifications') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT notification_id, category, severity, title, body_sanitized, target_route, created_at, read_at
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`,
      principal.sub,
    );
    return successEnvelope({ notifications: rows }, requestId, {
      freshness: rows.length ? 'FRESH' : 'UNAVAILABLE',
    });
  }

  if (request.method === 'PUT' && path === '/api/v1/account/notification-preferences') {
    const body = (await request.json().catch(() => null)) as { preferences?: unknown } | null;
    if (!body || !Array.isArray(body.preferences)) return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    for (const item of body.preferences) {
      if (!item || typeof item !== 'object') continue;
      const pref = item as Record<string, unknown>;
      if (typeof pref.category !== 'string' || typeof pref.channel !== 'string') continue;
      if (pref.channel === 'EMAIL') continue; // email channel not provisioned
      await env.DB.prepare(
        `INSERT INTO notification_preferences (user_id, category, channel, enabled, updated_at)
         VALUES (?, ?, 'IN_APP', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, category, channel) DO UPDATE SET
           enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP`,
      )
        .bind(principal.sub, pref.category, pref.enabled === false ? 0 : 1)
        .run();
    }
    return successEnvelope({ updated: true, emailChannel: 'UNAVAILABLE' }, requestId);
  }

  if (request.method === 'POST' && path === '/api/v1/account/support-cases') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const category = typeof body.category === 'string' ? body.category : '';
    const description = typeof body.description === 'string' ? sanitizeSupportText(body.description) : null;
    if (subject.length < 3 || subject.length > 200) return errorEnvelope('INVALID_SUBJECT', 400, requestId);
    if (!description) return errorEnvelope('INVALID_DESCRIPTION', 400, requestId);
    if (!['ACCOUNT', 'BILLING', 'LICENSE', 'TECHNICAL', 'PRIVACY', 'OTHER'].includes(category)) {
      return errorEnvelope('INVALID_CATEGORY', 400, requestId);
    }
    const caseId = `case_${crypto.randomUUID()}`;
    await env.DB.prepare(
      `INSERT INTO support_cases
        (case_id, user_id, category, subject, sanitized_description, status, priority)
       VALUES (?, ?, ?, ?, ?, 'OPEN', 'NORMAL')`,
    )
      .bind(caseId, principal.sub, category, subject, description)
      .run();
    const messageId = `msg_${crypto.randomUUID()}`;
    await env.DB.prepare(
      `INSERT INTO support_messages (message_id, case_id, sender_id, visibility, message_text_sanitized)
       VALUES (?, ?, ?, 'CUSTOMER', ?)`,
    )
      .bind(messageId, caseId, principal.sub, description)
      .run();
    return successEnvelope({ caseId, status: 'OPEN' }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/account/support-cases') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT case_id, category, priority, status, subject, created_at, updated_at, resolved_at
       FROM support_cases WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100`,
      principal.sub,
    );
    return successEnvelope({ cases: rows }, requestId);
  }

  const caseMatch = path.match(/^\/api\/v1\/account\/support-cases\/([^/]+)$/);
  if (request.method === 'GET' && caseMatch) {
    const caseId = decodeURIComponent(caseMatch[1]);
    const supportCase = await env.DB.prepare(
      `SELECT case_id, category, priority, status, subject, sanitized_description, created_at, updated_at, resolved_at
       FROM support_cases WHERE case_id = ? AND user_id = ? LIMIT 1`,
    )
      .bind(caseId, principal.sub)
      .first<Record<string, unknown>>();
    if (!supportCase) return errorEnvelope('NOT_FOUND', 404, requestId);
    const messages = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT message_id, visibility, message_text_sanitized, created_at
       FROM support_messages WHERE case_id = ? AND visibility = 'CUSTOMER' ORDER BY created_at ASC`,
      caseId,
    );
    return successEnvelope({ case: supportCase, messages }, requestId);
  }

  const caseMsgMatch = path.match(/^\/api\/v1\/account\/support-cases\/([^/]+)\/messages$/);
  if (request.method === 'POST' && caseMsgMatch) {
    const caseId = decodeURIComponent(caseMsgMatch[1]);
    const owned = await env.DB.prepare(
      `SELECT case_id FROM support_cases WHERE case_id = ? AND user_id = ? LIMIT 1`,
    )
      .bind(caseId, principal.sub)
      .first<{ case_id: string }>();
    if (!owned) return errorEnvelope('NOT_FOUND', 404, requestId);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const text = typeof body?.message === 'string' ? sanitizeSupportText(body.message) : null;
    if (!text) return errorEnvelope('INVALID_MESSAGE', 400, requestId);
    const messageId = `msg_${crypto.randomUUID()}`;
    await env.DB.prepare(
      `INSERT INTO support_messages (message_id, case_id, sender_id, visibility, message_text_sanitized)
       VALUES (?, ?, ?, 'CUSTOMER', ?)`,
    )
      .bind(messageId, caseId, principal.sub, text)
      .run();
    await env.DB.prepare(
      `UPDATE support_cases SET updated_at = CURRENT_TIMESTAMP, status = 'PENDING_AGENT' WHERE case_id = ?`,
    )
      .bind(caseId)
      .run();
    return successEnvelope({ messageId }, requestId);
  }

  return errorEnvelope('NOT_FOUND', 404, requestId);
}

async function handleAdmin(
  request: Request,
  env: PanelsEnv,
  principal: AuthPrincipal,
  path: string,
): Promise<Response> {
  const requestId = requestIdFrom(request);
  const url = new URL(request.url);

  const routeCapability = ((): SystemCapability | null => {
    if (path === '/api/v1/admin/overview') return 'dashboard.read';
    if (path.startsWith('/api/v1/admin/users')) {
      if (path.endsWith('/activity')) return 'users.activity.read';
      if (path.endsWith('/devices')) return 'devices.admin.read';
      return 'users.read';
    }
    if (path.startsWith('/api/v1/admin/billing') || path.startsWith('/api/v1/admin/subscriptions') || path.startsWith('/api/v1/admin/orders')) {
      return 'billing.read';
    }
    if (path.startsWith('/api/v1/admin/payment-events')) return 'billing.events.read';
    if (path.startsWith('/api/v1/admin/analytics')) return 'analytics.read';
    if (path.startsWith('/api/v1/admin/shahab')) return 'ops.shahab.read';
    if (path.startsWith('/api/v1/admin/infrastructure')) return 'infrastructure.read';
    if (path.startsWith('/api/v1/admin/security/sessions')) return 'security.sessions.read';
    if (path.startsWith('/api/v1/admin/security')) return 'security.read';
    if (path.startsWith('/api/v1/admin/access/grant-requests') && request.method === 'POST' && path.endsWith('/approve')) {
      return 'system_admin.grants.approve';
    }
    if (path.startsWith('/api/v1/admin/access/grant-requests') && request.method === 'POST' && path.endsWith('/reject')) {
      return 'system_admin.grants.approve';
    }
    if (path.startsWith('/api/v1/admin/access/grant-requests') && request.method === 'POST') {
      return 'system_admin.grants.request';
    }
    if (path.startsWith('/api/v1/admin/access/memberships') && request.method === 'POST') {
      return 'system_admin.grants.revoke';
    }
    if (path.startsWith('/api/v1/admin/access')) return 'system_admin.grants.read';
    if (path.startsWith('/api/v1/admin/audit-events')) return 'audit.read';
    if (path.startsWith('/api/v1/admin/support-cases') && path.endsWith('/assign')) return 'support.assign';
    if (path.startsWith('/api/v1/admin/support-cases') && path.endsWith('/notes')) return 'support.notes.write';
    if (path === '/api/v1/admin/support-cases' && request.method === 'POST') return 'support.assign';
    if (path.startsWith('/api/v1/admin/support-cases')) return 'support.read';
    if (path.startsWith('/api/v1/admin/incidents') && request.method === 'POST') return 'incidents.manage';
    if (path.startsWith('/api/v1/admin/incidents')) return 'incidents.read';
    return null;
  })();

  if (!routeCapability) return errorEnvelope('NOT_FOUND', 404, requestId);
  const adminOrError = await requireAdmin(env, principal, routeCapability, requestId);
  if (adminOrError instanceof Response) return adminOrError;
  const admin = adminOrError;

  if (request.method === 'GET' && path === '/api/v1/admin/overview') {
    const users = await env.DB.prepare(`SELECT COUNT(*) AS c FROM users`).bind().first<{ c: number }>();
    const activeSubs = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM subscriptions WHERE status = 'ACTIVE'`,
    )
      .bind()
      .first<{ c: number }>();
    const usage30 = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM usage_events WHERE created_at >= datetime('now', '-30 days')`,
    )
      .bind()
      .first<{ c: number }>();
    const environment = (env.ENVIRONMENT ?? 'unknown').toUpperCase();
    return successEnvelope(
      {
        environment,
        kpis: {
          registeredAccounts: { value: users?.c ?? null, status: users ? 'OK' : 'UNAVAILABLE' },
          activeSubscriptions: { value: activeSubs?.c ?? null, status: activeSubs ? 'OK' : 'UNAVAILABLE' },
          usageEventsLast30Days: { value: usage30?.c ?? null, status: usage30 ? 'OK' : 'UNAVAILABLE' },
          activeUsers: { value: null, status: 'UNAVAILABLE', note: 'Distinct active-user policy not approved for APP_LAUNCH.' },
          revenue: { value: null, status: 'UNAVAILABLE', note: 'No verified payment provider settlement.' },
        },
        roles: admin.roles,
        scopes: admin.scopes,
      },
      requestId,
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/users') {
    const cursor = decodeCursor(url.searchParams.get('cursor'));
    if (!cursor) return errorEnvelope('INVALID_CURSOR', 400, requestId);
    const limit = parseLimit(url.searchParams.get('limit'));
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 128);
    const rows = q
      ? await queryAll<Record<string, unknown>>(
          env.DB,
          `SELECT user_id, email, status, created_at FROM users
           WHERE email LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
          `%${q.replace(/[%_]/g, '')}%`,
          limit + 1,
          cursor.offset,
        )
      : await queryAll<Record<string, unknown>>(
          env.DB,
          `SELECT user_id, email, status, created_at FROM users
           ORDER BY created_at DESC LIMIT ? OFFSET ?`,
          limit + 1,
          cursor.offset,
        );
    const hasMore = rows.length > limit;
    return pageEnvelope(
      (hasMore ? rows.slice(0, limit) : rows).map((row) => ({
        userId: row.user_id,
        email: row.email,
        status: row.status,
        createdAt: row.created_at,
      })),
      {
        nextCursor: hasMore ? encodeCursor(cursor.offset + limit) : null,
        hasMore,
        limit,
      },
      requestId,
    );
  }

  const userMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)$/);
  if (request.method === 'GET' && userMatch) {
    const userId = decodeURIComponent(userMatch[1]);
    const user = await env.DB.prepare(
      `SELECT user_id, email, status, created_at, updated_at FROM users WHERE user_id = ? LIMIT 1`,
    )
      .bind(userId)
      .first<Record<string, unknown>>();
    if (!user) return errorEnvelope('NOT_FOUND', 404, requestId);
    const subscription = await env.DB.prepare(
      `SELECT subscription_id, plan_tier, status, current_period_end FROM subscriptions
       WHERE user_id = ? ORDER BY current_period_end DESC LIMIT 1`,
    )
      .bind(userId)
      .first<Record<string, unknown>>();
    return successEnvelope({ user, subscription: subscription ?? null }, requestId);
  }

  const userActivityMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/activity$/);
  if (request.method === 'GET' && userActivityMatch) {
    const userId = decodeURIComponent(userActivityMatch[1]);
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT event_type, quantity, created_at, platform FROM usage_events
       WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`,
      userId,
    );
    return successEnvelope({ activity: rows }, requestId);
  }

  const userDevicesMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/devices$/);
  if (request.method === 'GET' && userDevicesMatch) {
    const userId = decodeURIComponent(userDevicesMatch[1]);
    const seats = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT substr(device_fingerprint_hash,1,8) AS fingerprint_preview, created_at, last_seen_at, revoked_at
       FROM device_seats WHERE user_id = ?`,
      userId,
    );
    return successEnvelope({ devices: seats }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/billing/summary') {
    const byStatus = await queryAll<{ status: string; c: number }>(
      env.DB,
      `SELECT status, COUNT(*) AS c FROM payment_orders GROUP BY status`,
    );
    return successEnvelope(
      {
        ordersByStatus: byStatus,
        grossRevenue: { status: 'UNAVAILABLE', note: 'Provider settlement not enabled.' },
        checkoutEnabled: false,
      },
      requestId,
      { freshness: 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/subscriptions') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT subscription_id, user_id, plan_tier, status, current_period_end, created_at
       FROM subscriptions ORDER BY created_at DESC LIMIT 100`,
    );
    return successEnvelope({ subscriptions: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/orders') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT order_id, user_id, provider, plan_tier, amount_minor_units, currency, status, created_at
       FROM payment_orders ORDER BY created_at DESC LIMIT 100`,
    );
    return successEnvelope({ orders: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/payment-events') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT provider, provider_event_id, processing_status, received_at, processed_at
       FROM payment_webhook_events ORDER BY received_at DESC LIMIT 100`,
    );
    return successEnvelope({ events: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/analytics/series') {
    const rollups = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT date, timezone, metric_id, value, source_as_of FROM analytics_daily_rollups
       ORDER BY date DESC LIMIT 100`,
    );
    const usageFallback = await queryAll<{ day: string; event_type: string; total: number }>(
      env.DB,
      `SELECT date(created_at) AS day, event_type, SUM(quantity) AS total
       FROM usage_events WHERE created_at >= datetime('now', '-30 days')
       GROUP BY date(created_at), event_type ORDER BY day DESC`,
    );
    return successEnvelope(
      {
        rollups,
        usageEventSeries: usageFallback,
        activeUsersSeries: { status: 'UNAVAILABLE' },
      },
      requestId,
      { freshness: rollups.length ? 'FRESH' : 'STALE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/analytics/cohorts') {
    return successEnvelope(
      { status: 'UNAVAILABLE', note: 'Cohort retention requires approved active-user definition.' },
      requestId,
      { freshness: 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/shahab/health') {
    return successEnvelope(
      {
        status: 'UNAVAILABLE',
        note: 'No consented global SHAHAB telemetry pipeline is provisioned on Cloudflare.',
      },
      requestId,
      { freshness: 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/shahab/events') {
    return successEnvelope({ events: [], status: 'UNAVAILABLE' }, requestId, {
      freshness: 'UNAVAILABLE',
    });
  }

  if (request.method === 'GET' && path === '/api/v1/admin/infrastructure/health') {
    let database: 'connected' | 'unavailable' = 'unavailable';
    try {
      const readiness = await env.DB.prepare('SELECT 1 AS ready').bind().first<{ ready: number }>();
      database = readiness?.ready === 1 ? 'connected' : 'unavailable';
    } catch {
      database = 'unavailable';
    }
    return successEnvelope(
      {
        environment: 'STAGING',
        worker: { backend: 'audiocode-backend-staging', readOnly: true },
        database,
        r2: 'NOT_PROVISIONED',
        queues: 'NOT_PROVISIONED',
        durableObjects: 'NOT_PROVISIONED',
        controls: { deploy: false, dns: false, secrets: false, migrations: false },
      },
      requestId,
      { freshness: database === 'connected' ? 'FRESH' : 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/security/events') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT event_id, occurred_at, actor_id, capability, action, outcome, target_type, target_id
       FROM admin_audit_events
       WHERE capability LIKE 'security%' OR action IN ('REVOKE', 'LOGIN_DENIED', 'PASSWORD_CHANGE')
       ORDER BY occurred_at DESC LIMIT 100`,
    );
    return successEnvelope({ events: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/security/sessions') {
    return successEnvelope(
      { status: 'UNAVAILABLE', note: 'Durable session directory is not provisioned beyond JWT revocation.' },
      requestId,
      { freshness: 'UNAVAILABLE' },
    );
  }

  if (request.method === 'GET' && path === '/api/v1/admin/access/memberships') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT membership_id, user_id, role, scope, status, granted_at, expires_at, revoked_at
       FROM system_admin_memberships ORDER BY granted_at DESC LIMIT 200`,
    );
    return successEnvelope({ memberships: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/access/grant-requests') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT request_id, requester_id, target_user_id, action, proposed_role, scope, reason, status, requested_at, decided_at
       FROM admin_grant_requests ORDER BY requested_at DESC LIMIT 200`,
    );
    return successEnvelope({ requests: rows }, requestId);
  }

  if (request.method === 'POST' && path === '/api/v1/admin/access/grant-requests') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    const targetUserId = typeof body.targetUserId === 'string' ? body.targetUserId : '';
    const proposedRole = body.proposedRole as SystemRole;
    const action = body.action === 'REVOKE' ? 'REVOKE' : 'GRANT';
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    const scope = parseScope(body.scope);
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim().slice(0, 128) : '';
    if (!targetUserId || reason.length < 8 || !VALID_ROLES.has(proposedRole) || !scope) {
      return errorEnvelope('INVALID_PAYLOAD', 400, requestId, {
        message: 'targetUserId, proposedRole, reason (≥8), and valid scope are required.',
      });
    }
    if (proposedRole === 'SUPER_ADMIN' && !isSuperAdmin(admin)) {
      return errorEnvelope('SUPER_ADMIN_REQUEST_FORBIDDEN', 403, requestId);
    }
    if (idempotencyKey) {
      const existing = await env.DB.prepare(
        `SELECT request_id, status FROM admin_grant_requests
         WHERE requester_id = ? AND reason = ? AND target_user_id = ? AND status = 'PENDING'
         ORDER BY requested_at DESC LIMIT 1`,
      )
        .bind(admin.userId, `${reason} [idem:${idempotencyKey}]`, targetUserId)
        .first<{ request_id: string; status: string }>();
      if (existing) {
        return successEnvelope({ requestId: existing.request_id, status: existing.status, idempotentReplay: true }, requestId);
      }
    }
    const durableReason = idempotencyKey ? `${reason} [idem:${idempotencyKey}]` : reason;
    const requestRowId = `agr_${crypto.randomUUID()}`;
    const insert = env.DB.prepare(
      `INSERT INTO admin_grant_requests
        (request_id, requester_id, target_user_id, action, proposed_role, scope, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
    ).bind(requestRowId, admin.userId, targetUserId, action, proposedRole, scope, durableReason);
    const mutation = await runMutationWithAudit(
      env,
      [insert],
      {
        actorId: admin.userId,
        actorRole: admin.roles[0] ?? null,
        capability: 'system_admin.grants.request',
        targetType: 'admin_grant_request',
        targetId: requestRowId,
        action: 'CREATE',
        outcome: 'SUCCESS',
        requestId,
        safeMetadata: { scope, proposedRole, action },
      },
    );
    if ('error' in mutation) {
      return errorEnvelope(mutation.error, 503, requestId, { retryable: true });
    }
    return successEnvelope({ requestId: requestRowId, status: 'PENDING', scope }, requestId);
  }

  const approveMatch = path.match(/^\/api\/v1\/admin\/access\/grant-requests\/([^/]+)\/approve$/);
  if (request.method === 'POST' && approveMatch) {
    const grantRequestId = decodeURIComponent(approveMatch[1]);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown> | null;
    const grant = await env.DB.prepare(
      `SELECT request_id, requester_id, target_user_id, action, proposed_role, scope, status
       FROM admin_grant_requests WHERE request_id = ? LIMIT 1`,
    )
      .bind(grantRequestId)
      .first<{
        request_id: string;
        requester_id: string;
        target_user_id: string;
        action: 'GRANT' | 'REVOKE';
        proposed_role: SystemRole;
        scope: string;
        status: string;
      }>();
    if (!grant || grant.status !== 'PENDING') return errorEnvelope('NOT_FOUND', 404, requestId);
    if (grant.requester_id === admin.userId) {
      return errorEnvelope('SELF_APPROVAL_FORBIDDEN', 409, requestId);
    }
    const approvedScope = parseScope(grant.scope);
    if (!approvedScope) return errorEnvelope('INVALID_SCOPE', 400, requestId);
    if (grant.proposed_role === 'SUPER_ADMIN') {
      if (!isSuperAdmin(admin)) {
        return errorEnvelope('SUPER_ADMIN_APPROVAL_REQUIRED', 403, requestId);
      }
      const requesterIsSuper = await env.DB.prepare(
        `SELECT membership_id FROM system_admin_memberships
         WHERE user_id = ? AND role = 'SUPER_ADMIN' AND status = 'ACTIVE' LIMIT 1`,
      )
        .bind(grant.requester_id)
        .first<{ membership_id: string }>();
      if (!requesterIsSuper) {
        return errorEnvelope('DUAL_SUPER_ADMIN_REQUIRED', 403, requestId);
      }
      const stepped = await consumeMfaStepUp(env.DB, admin.userId, readStepUpToken(request, body));
      if (!stepped) return errorEnvelope('MFA_STEP_UP_REQUIRED', 403, requestId);
    }

    const statements: RunnableStatement[] = [];
    if (grant.action === 'GRANT') {
      const membershipId = `sam_${crypto.randomUUID()}`;
      statements.push(
        env.DB.prepare(
          `INSERT INTO system_admin_memberships
            (membership_id, user_id, role, capabilities_json, scope, status, granted_by)
           VALUES (?, ?, ?, '[]', ?, 'ACTIVE', ?)`,
        ).bind(membershipId, grant.target_user_id, grant.proposed_role, approvedScope, admin.userId),
      );
    } else if (grant.proposed_role === 'SUPER_ADMIN') {
      statements.push(
        env.DB.prepare(
          `UPDATE system_admin_memberships
           SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP
           WHERE user_id = ? AND role = 'SUPER_ADMIN' AND status = 'ACTIVE'
             AND (
               SELECT COUNT(*) FROM system_admin_memberships
               WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE'
                 AND (scope = ? OR scope = 'GLOBAL')
             ) > 1`,
        ).bind(grant.target_user_id, approvedScope),
      );
    } else {
      statements.push(
        env.DB.prepare(
          `UPDATE system_admin_memberships SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP
           WHERE user_id = ? AND role = ? AND status = 'ACTIVE'`,
        ).bind(grant.target_user_id, grant.proposed_role),
      );
    }
    statements.push(
      env.DB.prepare(
        `UPDATE admin_grant_requests SET status = 'APPROVED', approver_id = ?, decided_at = CURRENT_TIMESTAMP
         WHERE request_id = ? AND status = 'PENDING'`,
      ).bind(admin.userId, grantRequestId),
    );
    const mutation = await runMutationWithAudit(env, statements, {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'system_admin.grants.approve',
      targetType: 'admin_grant_request',
      targetId: grantRequestId,
      action: 'APPROVE',
      outcome: 'SUCCESS',
      requestId,
      safeMetadata: { scope: approvedScope, proposedRole: grant.proposed_role },
    });
    if ('error' in mutation) {
      return errorEnvelope(mutation.error === 'AUDIT_WRITE_FAILED' ? 'AUDIT_WRITE_FAILED' : 'MUTATION_FAILED', 503, requestId, {
        retryable: true,
      });
    }
    if (grant.action === 'REVOKE' && grant.proposed_role === 'SUPER_ADMIN') {
      const stillActive = await env.DB.prepare(
        `SELECT COUNT(*) AS c FROM system_admin_memberships
         WHERE user_id = ? AND role = 'SUPER_ADMIN' AND status = 'ACTIVE'`,
      )
        .bind(grant.target_user_id)
        .first<{ c: number }>();
      if ((stillActive?.c ?? 0) > 0) {
        return errorEnvelope('LAST_SUPER_ADMIN_PROTECTED', 409, requestId);
      }
    }
    return successEnvelope({ approved: true, requestId: grantRequestId, scope: approvedScope }, requestId);
  }

  const rejectMatch = path.match(/^\/api\/v1\/admin\/access\/grant-requests\/([^/]+)\/reject$/);
  if (request.method === 'POST' && rejectMatch) {
    const grantRequestId = decodeURIComponent(rejectMatch[1]);
    const rejectStmt = env.DB.prepare(
      `UPDATE admin_grant_requests SET status = 'REJECTED', approver_id = ?, decided_at = CURRENT_TIMESTAMP
       WHERE request_id = ? AND status = 'PENDING'`,
    ).bind(admin.userId, grantRequestId);
    const mutation = await runMutationWithAudit(env, [rejectStmt], {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'system_admin.grants.approve',
      targetType: 'admin_grant_request',
      targetId: grantRequestId,
      action: 'REJECT',
      outcome: 'SUCCESS',
      requestId,
    });
    if ('error' in mutation) {
      return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
    }
    return successEnvelope({ rejected: true }, requestId);
  }

  const revokeMembershipMatch = path.match(/^\/api\/v1\/admin\/access\/memberships\/([^/]+)\/revoke$/);
  if (request.method === 'POST' && revokeMembershipMatch) {
    const membershipId = decodeURIComponent(revokeMembershipMatch[1]);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown> | null;
    const membership = await env.DB.prepare(
      `SELECT membership_id, user_id, role, scope, status FROM system_admin_memberships WHERE membership_id = ?`,
    )
      .bind(membershipId)
      .first<{ membership_id: string; user_id: string; role: SystemRole; scope: string; status: string }>();
    if (!membership || membership.status !== 'ACTIVE') return errorEnvelope('NOT_FOUND', 404, requestId);

    // SUPER_ADMIN direct revoke is forbidden — force dual-approval workflow (AUD-ADM-004/005).
    if (membership.role === 'SUPER_ADMIN') {
      const reason =
        typeof body?.reason === 'string' && body.reason.trim().length >= 8
          ? body.reason.trim()
          : 'Revoke SUPER_ADMIN via dual-approval workflow';
      const scope = parseScope(membership.scope) ?? 'STAGING';
      const requestRowId = `agr_${crypto.randomUUID()}`;
      const insert = env.DB.prepare(
        `INSERT INTO admin_grant_requests
          (request_id, requester_id, target_user_id, action, proposed_role, scope, reason, status)
         VALUES (?, ?, ?, 'REVOKE', 'SUPER_ADMIN', ?, ?, 'PENDING')`,
      ).bind(requestRowId, admin.userId, membership.user_id, scope, reason);
      const mutation = await runMutationWithAudit(env, [insert], {
        actorId: admin.userId,
        actorRole: admin.roles[0] ?? null,
        capability: 'system_admin.grants.revoke',
        targetType: 'admin_grant_request',
        targetId: requestRowId,
        action: 'CREATE_REVOKE_REQUEST',
        outcome: 'SUCCESS',
        requestId,
        safeMetadata: { membershipId, scope },
      });
      if ('error' in mutation) {
        return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
      }
      return successEnvelope(
        {
          revoked: false,
          workflowRequired: true,
          grantRequestId: requestRowId,
          message: 'SUPER_ADMIN revoke requires dual SUPER_ADMIN approval.',
        },
        requestId,
      );
    }

    const stepped = await consumeMfaStepUp(env.DB, admin.userId, readStepUpToken(request, body));
    if (isSuperAdmin(admin) && !stepped) {
      return errorEnvelope('MFA_STEP_UP_REQUIRED', 403, requestId);
    }
    const revokeStmt = env.DB.prepare(
      `UPDATE system_admin_memberships SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP
       WHERE membership_id = ? AND status = 'ACTIVE'`,
    ).bind(membershipId);
    const mutation = await runMutationWithAudit(env, [revokeStmt], {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'system_admin.grants.revoke',
      targetType: 'system_admin_membership',
      targetId: membershipId,
      action: 'REVOKE',
      outcome: 'SUCCESS',
      requestId,
    });
    if ('error' in mutation) {
      return errorEnvelope(mutation.error === 'AUDIT_WRITE_FAILED' ? 'AUDIT_WRITE_FAILED' : 'MUTATION_FAILED', 503, requestId, {
        retryable: true,
      });
    }
    return successEnvelope({ revoked: true }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/audit-events') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT event_id, occurred_at, actor_id, actor_role, capability, target_type, target_id, action, outcome, request_id
       FROM admin_audit_events ORDER BY occurred_at DESC LIMIT 200`,
    );
    return successEnvelope({ events: rows }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/audit-events/verify-chain') {
    const verification = await verifyAdminAuditChain(env.DB);
    return successEnvelope({ verification }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/support-cases') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT case_id, user_id, category, priority, status, subject, assigned_to, created_at, updated_at
       FROM support_cases ORDER BY updated_at DESC LIMIT 200`,
    );
    return successEnvelope({ cases: rows }, requestId);
  }

  if (request.method === 'POST' && path === '/api/v1/admin/support-cases') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const userId = typeof body?.userId === 'string' ? body.userId : '';
    const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 200) : '';
    const category = typeof body?.category === 'string' ? body.category.trim().slice(0, 64) : 'GENERAL';
    const description =
      typeof body?.description === 'string' ? sanitizeSupportText(body.description) : null;
    if (!userId || subject.length < 3 || !description) {
      return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    }
    const caseId = `case_${crypto.randomUUID()}`;
    const insert = env.DB.prepare(
      `INSERT INTO support_cases
        (case_id, user_id, category, subject, sanitized_description, status, priority)
       VALUES (?, ?, ?, ?, ?, 'OPEN', 'NORMAL')`,
    ).bind(caseId, userId, category, subject, description);
    const mutation = await runMutationWithAudit(env, [insert], {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'support.assign',
      targetType: 'support_case',
      targetId: caseId,
      action: 'CREATE',
      outcome: 'SUCCESS',
      requestId,
    });
    if ('error' in mutation) {
      return errorEnvelope('MUTATION_FAILED', 503, requestId, { retryable: true });
    }
    return successEnvelope({ caseId, status: 'OPEN' }, requestId);
  }

  const assignMatch = path.match(/^\/api\/v1\/admin\/support-cases\/([^/]+)\/assign$/);
  if (request.method === 'POST' && assignMatch) {
    const caseId = decodeURIComponent(assignMatch[1]);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const assignee = typeof body?.assigneeUserId === 'string' ? body.assigneeUserId : admin.userId;
    const assignStmt = env.DB.prepare(
      `UPDATE support_cases SET assigned_to = ?, status = 'PENDING_AGENT', updated_at = CURRENT_TIMESTAMP
       WHERE case_id = ?`,
    ).bind(assignee, caseId);
    const result = await assignStmt.run();
    if (!result.success || (result.meta?.changes ?? 0) < 1) {
      return errorEnvelope('NOT_FOUND', 404, requestId, { message: 'Support case not found or unchanged.' });
    }
    const audit = await appendAdminAudit(env.DB, {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'support.assign',
      targetType: 'support_case',
      targetId: caseId,
      action: 'ASSIGN',
      outcome: 'SUCCESS',
      requestId,
    });
    if ('error' in audit) return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
    return successEnvelope({ assigned: true, assigneeUserId: assignee }, requestId);
  }

  const notesMatch = path.match(/^\/api\/v1\/admin\/support-cases\/([^/]+)\/notes$/);
  if (request.method === 'POST' && notesMatch) {
    const caseId = decodeURIComponent(notesMatch[1]);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const text = typeof body?.note === 'string' ? sanitizeSupportText(body.note) : null;
    if (!text) return errorEnvelope('INVALID_NOTE', 400, requestId);
    const existing = await env.DB.prepare(
      `SELECT case_id FROM support_cases WHERE case_id = ? LIMIT 1`,
    )
      .bind(caseId)
      .first<{ case_id: string }>();
    if (!existing) return errorEnvelope('NOT_FOUND', 404, requestId);
    const messageId = `msg_${crypto.randomUUID()}`;
    const insert = env.DB.prepare(
      `INSERT INTO support_messages (message_id, case_id, sender_id, visibility, message_text_sanitized)
       VALUES (?, ?, ?, 'INTERNAL', ?)`,
    ).bind(messageId, caseId, admin.userId, text);
    const mutation = await runMutationWithAudit(env, [insert], {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'support.notes.write',
      targetType: 'support_case',
      targetId: caseId,
      action: 'INTERNAL_NOTE',
      outcome: 'SUCCESS',
      requestId,
    });
    if ('error' in mutation) {
      return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
    }
    return successEnvelope({ messageId, visibility: 'INTERNAL' }, requestId);
  }

  if (request.method === 'GET' && path === '/api/v1/admin/incidents') {
    const rows = await queryAll<Record<string, unknown>>(
      env.DB,
      `SELECT incident_id, title, severity, state, owner_id, environment, detected_at, acknowledged_at, resolved_at, version
       FROM admin_incidents ORDER BY detected_at DESC LIMIT 200`,
    );
    return successEnvelope({ incidents: rows }, requestId);
  }

  if (request.method === 'POST' && path === '/api/v1/admin/incidents') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const title = typeof body?.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const severity = typeof body?.severity === 'string' ? body.severity : 'SEV3';
    if (!title || !['SEV1', 'SEV2', 'SEV3', 'SEV4'].includes(severity)) {
      return errorEnvelope('INVALID_PAYLOAD', 400, requestId);
    }
    const incidentId = `inc_${crypto.randomUUID()}`;
    const environment = (env.ENVIRONMENT ?? 'staging').toUpperCase();
    const insert = env.DB.prepare(
      `INSERT INTO admin_incidents
        (incident_id, title, severity, state, owner_id, environment, version)
       VALUES (?, ?, ?, 'OPEN', ?, ?, 1)`,
    ).bind(incidentId, title, severity, admin.userId, environment);
    const mutation = await runMutationWithAudit(env, [insert], {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'incidents.manage',
      targetType: 'admin_incident',
      targetId: incidentId,
      action: 'CREATE',
      outcome: 'SUCCESS',
      requestId,
      safeMetadata: { severity, environment },
    });
    if ('error' in mutation) {
      return errorEnvelope('MUTATION_FAILED', 503, requestId, { retryable: true });
    }
    return successEnvelope({ incidentId, state: 'OPEN' }, requestId);
  }

  const incidentMatch = path.match(/^\/api\/v1\/admin\/incidents\/([^/]+)$/);
  if (request.method === 'GET' && incidentMatch) {
    const incidentId = decodeURIComponent(incidentMatch[1]);
    const incident = await env.DB.prepare(
      `SELECT incident_id, title, severity, state, owner_id, environment, detected_at, acknowledged_at, resolved_at, version
       FROM admin_incidents WHERE incident_id = ? LIMIT 1`,
    )
      .bind(incidentId)
      .first<Record<string, unknown>>();
    if (!incident) return errorEnvelope('NOT_FOUND', 404, requestId);
    return successEnvelope({ incident }, requestId);
  }

  const incidentTransitionMatch = path.match(/^\/api\/v1\/admin\/incidents\/([^/]+)\/transition$/);
  if (request.method === 'POST' && incidentTransitionMatch) {
    const incidentId = decodeURIComponent(incidentTransitionMatch[1]);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const state = typeof body?.state === 'string' ? body.state : '';
    const expectedVersion =
      typeof body?.version === 'number' && Number.isSafeInteger(body.version) ? body.version : null;
    if (!['ACKNOWLEDGED', 'MITIGATING', 'RESOLVED', 'CLOSED'].includes(state)) {
      return errorEnvelope('INVALID_STATE', 400, requestId);
    }
    const current = await env.DB.prepare(
      `SELECT incident_id, state, version FROM admin_incidents WHERE incident_id = ? LIMIT 1`,
    )
      .bind(incidentId)
      .first<{ incident_id: string; state: string; version: number }>();
    if (!current) return errorEnvelope('NOT_FOUND', 404, requestId);
    const allowed = INCIDENT_TRANSITIONS[current.state] ?? [];
    if (!allowed.includes(state)) {
      return errorEnvelope('INVALID_TRANSITION', 409, requestId, {
        message: `Cannot transition from ${current.state} to ${state}.`,
      });
    }
    if (expectedVersion !== null && expectedVersion !== current.version) {
      return errorEnvelope('VERSION_CONFLICT', 409, requestId, {
        message: `Incident version mismatch (current=${current.version}).`,
      });
    }
    const transitionStmt = env.DB.prepare(
      `UPDATE admin_incidents SET
         state = ?,
         acknowledged_at = CASE WHEN ? = 'ACKNOWLEDGED' THEN CURRENT_TIMESTAMP ELSE acknowledged_at END,
         resolved_at = CASE WHEN ? IN ('RESOLVED', 'CLOSED') THEN CURRENT_TIMESTAMP ELSE resolved_at END,
         version = version + 1
       WHERE incident_id = ? AND version = ?`,
    ).bind(state, state, state, incidentId, current.version);
    const result = await transitionStmt.run();
    if (!result.success || (result.meta?.changes ?? 0) < 1) {
      return errorEnvelope('VERSION_CONFLICT', 409, requestId);
    }
    const audit = await appendAdminAudit(env.DB, {
      actorId: admin.userId,
      actorRole: admin.roles[0] ?? null,
      capability: 'incidents.manage',
      targetType: 'admin_incident',
      targetId: incidentId,
      action: 'TRANSITION',
      outcome: 'SUCCESS',
      requestId,
      safeMetadata: { state, from: current.state, version: current.version + 1 },
    });
    if ('error' in audit) return errorEnvelope('AUDIT_WRITE_FAILED', 503, requestId, { retryable: true });
    return successEnvelope({ transitioned: true, state, version: current.version + 1 }, requestId);
  }

  return errorEnvelope('NOT_FOUND', 404, requestId);
}

export async function handlePanelsApi(
  request: Request,
  env: PanelsEnv,
  principal: AuthPrincipal,
  path: string,
): Promise<Response | null> {
  if (path.startsWith('/api/v1/account')) {
    return handleAccount(request, env, principal, path);
  }
  if (path.startsWith('/api/v1/admin')) {
    return handleAdmin(request, env, principal, path);
  }
  return null;
}
