import type { AnalyticsD1Database } from "./db";
import {
  ANALYTICS_SCHEMA_VERSION,
  classifyReferrer,
  isAllowedEventName,
  normalizeReferrerClass,
  normalizeSurface,
  sanitizeProps,
  type AnalyticsIngestBody,
  type AnalyticsIngestEvent,
} from "./contract";

const MAX_BATCH = 25;

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

export type IngestResult = {
  accepted: number;
  duplicates: number;
  rejected: number;
  deadLetters: number;
};

async function writeDeadLetter(
  db: AnalyticsD1Database,
  reason: string,
  payload: unknown
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO analytics_ingest_dead_letters (id, received_at, reason, payload_json)
         VALUES (?, datetime('now'), ?, ?)`
      )
      .bind(newId("adl"), reason, JSON.stringify(payload).slice(0, 4000))
      .run();
  } catch {
    // Isolation: never throw from dead-letter path into product flows.
  }
}

async function bumpDailyRollup(
  db: AnalyticsD1Database,
  day: string,
  eventName: string,
  surface: string,
  actorUserId: string | null
): Promise<void> {
  // Approximate unique actors: increment unique_actors only when actor present.
  // Exact distinct counts can be refined later without changing SoT events.
  const uniqueDelta = actorUserId ? 1 : 0;
  await db
    .prepare(
      `INSERT INTO analytics_daily_rollups (day, event_name, surface, event_count, unique_actors, updated_at)
       VALUES (?, ?, ?, 1, ?, datetime('now'))
       ON CONFLICT(day, event_name, surface) DO UPDATE SET
         event_count = event_count + 1,
         unique_actors = unique_actors + excluded.unique_actors,
         updated_at = datetime('now')`
    )
    .bind(day, eventName, surface, uniqueDelta)
    .run();
}

async function insertOne(
  db: AnalyticsD1Database,
  event: AnalyticsIngestEvent,
  actorUserId: string | null,
  country: string | null,
  defaultReferrer: string
): Promise<"accepted" | "duplicate" | "rejected"> {
  if (!isAllowedEventName(event.eventName)) {
    await writeDeadLetter(db, "invalid_event_name", event);
    return "rejected";
  }

  const occurredAt =
    typeof event.occurredAt === "string" && event.occurredAt.length >= 10
      ? event.occurredAt
      : new Date().toISOString();
  const surface = normalizeSurface(event.surface);
  const referrerClass = event.referrerClass
    ? normalizeReferrerClass(event.referrerClass)
    : normalizeReferrerClass(defaultReferrer);
  const props = sanitizeProps(event.props);
  const pathClass =
    typeof event.pathClass === "string"
      ? event.pathClass.slice(0, 128)
      : null;
  const sessionId =
    typeof event.sessionId === "string" ? event.sessionId.slice(0, 128) : null;
  const idempotencyKey =
    typeof event.idempotencyKey === "string" && event.idempotencyKey.length > 0
      ? event.idempotencyKey.slice(0, 128)
      : null;
  const eventVersion =
    typeof event.eventVersion === "number" && event.eventVersion > 0
      ? Math.floor(event.eventVersion)
      : 1;

  const id = newId("aev");

  try {
    await db
      .prepare(
        `INSERT INTO analytics_events (
           id, occurred_at, received_at, event_name, event_version,
           actor_user_id, session_id, surface, referrer_class, country,
           path_class, props_json, idempotency_key, schema_version
         ) VALUES (?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id,
        occurredAt,
        event.eventName,
        eventVersion,
        actorUserId,
        sessionId,
        surface,
        referrerClass,
        country,
        pathClass,
        JSON.stringify(props),
        idempotencyKey,
        ANALYTICS_SCHEMA_VERSION
      )
      .run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("UNIQUE") || msg.includes("unique")) {
      return "duplicate";
    }
    await writeDeadLetter(db, `insert_failed:${msg.slice(0, 200)}`, event);
    return "rejected";
  }

  try {
    await bumpDailyRollup(
      db,
      dayKey(occurredAt),
      event.eventName,
      surface,
      actorUserId
    );
  } catch {
    // Rollup failure must not undo accepted event; isolate.
  }

  return "accepted";
}

export async function ingestAnalyticsBatch(
  db: AnalyticsD1Database,
  body: unknown,
  opts: {
    actorUserId: string | null;
    country: string | null;
    refererHeader: string | null;
  }
): Promise<IngestResult> {
  const result: IngestResult = {
    accepted: 0,
    duplicates: 0,
    rejected: 0,
    deadLetters: 0,
  };

  if (!body || typeof body !== "object" || !Array.isArray((body as AnalyticsIngestBody).events)) {
    await writeDeadLetter(db, "invalid_body", body);
    result.rejected = 1;
    result.deadLetters = 1;
    return result;
  }

  const events = (body as AnalyticsIngestBody).events.slice(0, MAX_BATCH);
  const defaultReferrer = classifyReferrer(opts.refererHeader);

  for (const event of events) {
    const status = await insertOne(
      db,
      event,
      opts.actorUserId,
      opts.country,
      defaultReferrer
    );
    if (status === "accepted") result.accepted += 1;
    else if (status === "duplicate") result.duplicates += 1;
    else {
      result.rejected += 1;
      result.deadLetters += 1;
    }
  }

  return result;
}
