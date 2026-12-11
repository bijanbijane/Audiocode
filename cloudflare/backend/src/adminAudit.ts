import type { D1Like } from './systemAuthz';

export type AdminAuditEventInput = {
  actorId: string | null;
  actorRole: string | null;
  capability: string;
  targetType: string;
  targetId: string | null;
  action: string;
  reason?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  requestId: string;
  safeMetadata?: Record<string, unknown>;
};

export type BoundD1Statement = {
  run(): Promise<{ success: boolean; meta?: { changes?: number }; results?: unknown[] }>;
  first?<T = unknown>(): Promise<T | null>;
  all?<T = unknown>(): Promise<{ results: T[] }>;
};

export type PreparedAuditInsert = {
  readonly eventId: string;
  readonly statement: BoundD1Statement;
  readonly integrityHash: string;
  readonly integrityPrev: string | null;
};

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(',')}}`;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readAuditHead(db: D1Like): Promise<{ lastEventId: string | null; lastIntegrityHash: string | null }> {
  try {
    const head = await db
      .prepare(`SELECT last_event_id, last_integrity_hash FROM admin_audit_head WHERE singleton = 1 LIMIT 1`)
      .bind()
      .first<{ last_event_id: string | null; last_integrity_hash: string | null }>();
    if (head) {
      return { lastEventId: head.last_event_id, lastIntegrityHash: head.last_integrity_hash };
    }
  } catch {
    /* fall through to legacy tip */
  }
  try {
    const prev = await db
      .prepare(`SELECT event_id, integrity_hash FROM admin_audit_events ORDER BY occurred_at DESC, event_id DESC LIMIT 1`)
      .bind()
      .first<{ event_id: string; integrity_hash: string }>();
    return {
      lastEventId: prev?.event_id ?? null,
      lastIntegrityHash: prev?.integrity_hash ?? null,
    };
  } catch {
    return { lastEventId: null, lastIntegrityHash: null };
  }
}

/** Build audit INSERT + head UPDATE statements for inclusion in a D1 batch. */
export async function prepareAdminAuditInsert(
  db: D1Like,
  event: AdminAuditEventInput,
): Promise<PreparedAuditInsert | { error: 'AUDIT_WRITE_FAILED' }> {
  const eventId = `aud_${crypto.randomUUID()}`;
  const occurredAt = new Date().toISOString();
  const head = await readAuditHead(db);
  const integrityPrev = head.lastIntegrityHash;
  const safeMetadata = event.safeMetadata ?? {};
  const integrityHash = await sha256Hex(
    stableStringify({
      eventId,
      occurredAt,
      actorId: event.actorId,
      actorRole: event.actorRole,
      capability: event.capability,
      targetType: event.targetType,
      targetId: event.targetId,
      action: event.action,
      reason: event.reason ?? null,
      outcome: event.outcome,
      requestId: event.requestId,
      safeMetadata,
      integrityPrev,
    }),
  );

  const statement = db.prepare(
    `INSERT INTO admin_audit_events (
      event_id, occurred_at, actor_id, actor_role, capability, target_type, target_id,
      action, reason, outcome, request_id, safe_metadata_json, integrity_prev, integrity_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    eventId,
    occurredAt,
    event.actorId,
    event.actorRole,
    event.capability,
    event.targetType,
    event.targetId,
    event.action,
    event.reason ?? null,
    event.outcome,
    event.requestId,
    JSON.stringify(safeMetadata),
    integrityPrev,
    integrityHash,
  );

  return { eventId, statement, integrityHash, integrityPrev };
}

export function prepareAuditHeadUpdate(db: D1Like, audit: PreparedAuditInsert): BoundD1Statement {
  // Conditional update prevents concurrent forks: only advance if tip still matches.
  if (audit.integrityPrev === null) {
    return db
      .prepare(
        `UPDATE admin_audit_head
         SET last_event_id = ?, last_integrity_hash = ?, updated_at = CURRENT_TIMESTAMP
         WHERE singleton = 1 AND last_integrity_hash IS NULL`,
      )
      .bind(audit.eventId, audit.integrityHash);
  }
  return db
    .prepare(
      `UPDATE admin_audit_head
       SET last_event_id = ?, last_integrity_hash = ?, updated_at = CURRENT_TIMESTAMP
       WHERE singleton = 1 AND last_integrity_hash = ?`,
    )
    .bind(audit.eventId, audit.integrityHash, audit.integrityPrev);
}

export async function appendAdminAudit(
  db: D1Like,
  event: AdminAuditEventInput,
): Promise<{ eventId: string } | { error: 'AUDIT_WRITE_FAILED' }> {
  const prepared = await prepareAdminAuditInsert(db, event);
  if ('error' in prepared) return prepared;
  const headUpdate = prepareAuditHeadUpdate(db, prepared);
  try {
    if (typeof db.batch === 'function') {
      const results = (await db.batch([prepared.statement, headUpdate])) as Array<{
        success?: boolean;
        meta?: { changes?: number };
      }>;
      const insertOk = results[0]?.success !== false;
      const headOk = (results[1]?.meta?.changes ?? 1) >= 1 && results[1]?.success !== false;
      if (!insertOk || !headOk) return { error: 'AUDIT_WRITE_FAILED' };
      return { eventId: prepared.eventId };
    }
    const insertResult = await prepared.statement.run();
    if (!insertResult.success) return { error: 'AUDIT_WRITE_FAILED' };
    const headResult = await headUpdate.run();
    if (!headResult.success || (headResult.meta?.changes ?? 0) < 1) {
      return { error: 'AUDIT_WRITE_FAILED' };
    }
    return { eventId: prepared.eventId };
  } catch {
    return { error: 'AUDIT_WRITE_FAILED' };
  }
}

/** Independent read-only verifier for the admin audit hash chain. */
export async function verifyAdminAuditChain(
  db: D1Like,
  options?: { limit?: number },
): Promise<{ ok: true; checked: number } | { ok: false; reason: string; atEventId?: string }> {
  const limit = options?.limit ?? 500;
  const statement = db.prepare(
    `SELECT event_id, occurred_at, actor_id, actor_role, capability, target_type, target_id,
            action, reason, outcome, request_id, safe_metadata_json, integrity_prev, integrity_hash
     FROM admin_audit_events
     ORDER BY occurred_at ASC, event_id ASC
     LIMIT ?`,
  );
  const bound = statement.bind(limit);
  let rows: Array<{
    event_id: string;
    occurred_at: string;
    actor_id: string | null;
    actor_role: string | null;
    capability: string;
    target_type: string;
    target_id: string | null;
    action: string;
    reason: string | null;
    outcome: string;
    request_id: string;
    safe_metadata_json: string;
    integrity_prev: string | null;
    integrity_hash: string;
  }> = [];
  if (typeof bound.all === 'function') {
    rows = (await bound.all<typeof rows[number]>()).results;
  } else {
    const ran = await bound.run();
    rows = ((ran.results as typeof rows | undefined) ?? []) as typeof rows;
  }

  let prev: string | null = null;
  for (const row of rows) {
    if ((row.integrity_prev ?? null) !== prev) {
      return { ok: false, reason: 'INTEGRITY_PREV_MISMATCH', atEventId: row.event_id };
    }
    let safeMetadata: Record<string, unknown> = {};
    try {
      safeMetadata = JSON.parse(row.safe_metadata_json || '{}') as Record<string, unknown>;
    } catch {
      return { ok: false, reason: 'METADATA_PARSE_FAILED', atEventId: row.event_id };
    }
    const expected = await sha256Hex(
      stableStringify({
        eventId: row.event_id,
        occurredAt: row.occurred_at,
        actorId: row.actor_id,
        actorRole: row.actor_role,
        capability: row.capability,
        targetType: row.target_type,
        targetId: row.target_id,
        action: row.action,
        reason: row.reason,
        outcome: row.outcome,
        requestId: row.request_id,
        safeMetadata,
        integrityPrev: row.integrity_prev,
      }),
    );
    if (expected !== row.integrity_hash) {
      return { ok: false, reason: 'INTEGRITY_HASH_MISMATCH', atEventId: row.event_id };
    }
    prev = row.integrity_hash;
  }
  return { ok: true, checked: rows.length };
}
