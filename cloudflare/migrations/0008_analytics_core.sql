-- 0008_analytics_core.sql
-- Observational product analytics only (AP-D1 / ADR-ANALYTICS-001).
-- Does NOT store audio, transcripts, project content, or authoritative
-- payment/subscription/license/referral business records.
-- Do not apply to Staging/Production without separate ops approval.

CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_version INTEGER NOT NULL DEFAULT 1,
  actor_user_id TEXT,
  session_id TEXT,
  surface TEXT NOT NULL CHECK (surface IN (
    'landing', 'studio', 'auth', 'billing', 'admin', 'system', 'unknown'
  )),
  referrer_class TEXT NOT NULL DEFAULT 'unknown' CHECK (referrer_class IN (
    'direct', 'internal', 'search', 'social', 'email', 'paid', 'unknown'
  )),
  country TEXT,
  path_class TEXT,
  props_json TEXT NOT NULL DEFAULT '{}',
  idempotency_key TEXT,
  schema_version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_events_idempotency
  ON analytics_events(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_analytics_events_occurred
  ON analytics_events(occurred_at);

CREATE INDEX IF NOT EXISTS idx_analytics_events_name_occurred
  ON analytics_events(event_name, occurred_at);

CREATE INDEX IF NOT EXISTS idx_analytics_events_actor
  ON analytics_events(actor_user_id, occurred_at);

CREATE TABLE IF NOT EXISTS analytics_daily_rollups (
  day TEXT NOT NULL,
  event_name TEXT NOT NULL,
  surface TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0,
  unique_actors INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (day, event_name, surface)
);

CREATE TABLE IF NOT EXISTS analytics_ingest_dead_letters (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0008_analytics_core');
