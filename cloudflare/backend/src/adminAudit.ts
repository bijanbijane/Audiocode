import type { D1Like } from './systemAuthz';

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

export async function appendAdminAudit(
  db: D1Like,
  event: {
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
  },
): Promise<{ eventId: string } | { error: 'AUDIT_WRITE_FAILED' }> {
  const eventId = `aud_${crypto.randomUUID()}`;
  const occurredAt = new Date().toISOString();
  let integrityPrev: string | null = null;
  try {
    const prev = await db
      .prepare(`SELECT integrity_hash FROM admin_audit_events ORDER BY occurred_at DESC, event_id DESC LIMIT 1`)
      .bind()
      .first<{ integrity_hash: string }>();
    integrityPrev = prev?.integrity_hash ?? null;
  } catch {
    integrityPrev = null;
  }

  const safeMetadata = event.safeMetadata ?? {};
  const integrityHash = await sha256Hex(
    stableStringify({
      eventId,
      occurredAt,
      actorId: event.actorId,
      capability: event.capability,
      targetType: event.targetType,
      targetId: event.targetId,
      action: event.action,
      outcome: event.outcome,
      requestId: event.requestId,
      safeMetadata,
      integrityPrev,
    }),
  );

  try {
    const result = await db
      .prepare(
        `INSERT INTO admin_audit_events (
          event_id, occurred_at, actor_id, actor_role, capability, target_type, target_id,
          action, reason, outcome, request_id, safe_metadata_json, integrity_prev, integrity_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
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
      )
      .run();
    if (!result.success) return { error: 'AUDIT_WRITE_FAILED' };
    return { eventId };
  } catch {
    return { error: 'AUDIT_WRITE_FAILED' };
  }
}
