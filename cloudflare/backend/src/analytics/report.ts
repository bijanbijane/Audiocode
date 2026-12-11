import type { AnalyticsD1Database } from "./db";

export type TrafficSummary = {
  from: string;
  to: string;
  totals: {
    events: number;
    uniqueActors: number;
  };
  byEvent: Array<{ eventName: string; count: number }>;
  bySurface: Array<{ surface: string; count: number }>;
  byDay: Array<{ day: string; count: number; uniqueActors: number }>;
  byReferrerClass: Array<{ referrerClass: string; count: number }>;
};

function defaultFrom(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - 13);
  return d.toISOString().slice(0, 10);
}

function defaultTo(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function getTrafficSummary(
  db: AnalyticsD1Database,
  query: { from?: string | null; to?: string | null }
): Promise<TrafficSummary> {
  const from = query.from && /^\d{4}-\d{2}-\d{2}$/.test(query.from)
    ? query.from
    : defaultFrom();
  const to = query.to && /^\d{4}-\d{2}-\d{2}$/.test(query.to)
    ? query.to
    : defaultTo();

  const fromIso = `${from}T00:00:00.000Z`;
  const toIso = `${to}T23:59:59.999Z`;

  const totalsRow = await db
    .prepare(
      `SELECT COUNT(*) AS events,
              COUNT(DISTINCT actor_user_id) AS unique_actors
       FROM analytics_events
       WHERE occurred_at >= ? AND occurred_at <= ?`
    )
    .bind(fromIso, toIso)
    .first<{ events: number; unique_actors: number }>();

  const byEvent = await db
    .prepare(
      `SELECT event_name AS eventName, COUNT(*) AS count
       FROM analytics_events
       WHERE occurred_at >= ? AND occurred_at <= ?
       GROUP BY event_name
       ORDER BY count DESC`
    )
    .bind(fromIso, toIso)
    .all<{ eventName: string; count: number }>();

  const bySurface = await db
    .prepare(
      `SELECT surface, COUNT(*) AS count
       FROM analytics_events
       WHERE occurred_at >= ? AND occurred_at <= ?
       GROUP BY surface
       ORDER BY count DESC`
    )
    .bind(fromIso, toIso)
    .all<{ surface: string; count: number }>();

  const byDay = await db
    .prepare(
      `SELECT day, SUM(event_count) AS count, SUM(unique_actors) AS uniqueActors
       FROM analytics_daily_rollups
       WHERE day >= ? AND day <= ?
       GROUP BY day
       ORDER BY day ASC`
    )
    .bind(from, to)
    .all<{ day: string; count: number; uniqueActors: number }>();

  const byReferrerClass = await db
    .prepare(
      `SELECT referrer_class AS referrerClass, COUNT(*) AS count
       FROM analytics_events
       WHERE occurred_at >= ? AND occurred_at <= ?
       GROUP BY referrer_class
       ORDER BY count DESC`
    )
    .bind(fromIso, toIso)
    .all<{ referrerClass: string; count: number }>();

  return {
    from,
    to,
    totals: {
      events: Number(totalsRow?.events ?? 0),
      uniqueActors: Number(totalsRow?.unique_actors ?? 0),
    },
    byEvent: (byEvent.results ?? []).map((r) => ({
      eventName: r.eventName,
      count: Number(r.count),
    })),
    bySurface: (bySurface.results ?? []).map((r) => ({
      surface: r.surface,
      count: Number(r.count),
    })),
    byDay: (byDay.results ?? []).map((r) => ({
      day: r.day,
      count: Number(r.count),
      uniqueActors: Number(r.uniqueActors),
    })),
    byReferrerClass: (byReferrerClass.results ?? []).map((r) => ({
      referrerClass: r.referrerClass,
      count: Number(r.count),
    })),
  };
}
