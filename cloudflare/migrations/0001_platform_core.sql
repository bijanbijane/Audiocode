-- AudioCode Cloudflare D1 platform metadata schema.
-- Scope: accounts, subscription entitlements, payment ledger, usage telemetry,
-- and privacy-minimized error reports. User audio, transcripts, model files,
-- project files, and rendered outputs are deliberately excluded.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'SUSPENDED', 'DELETED')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS subscriptions (
  subscription_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  plan_tier TEXT NOT NULL
    CHECK (plan_tier IN ('FREE_TRIAL', 'PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')),
  status TEXT NOT NULL
    CHECK (status IN ('ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED')),
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audiocode_subscriptions_user_status
  ON subscriptions(user_id, status, current_period_end DESC);

CREATE TABLE IF NOT EXISTS payment_orders (
  order_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
  provider TEXT NOT NULL CHECK (length(provider) BETWEEN 2 AND 32),
  provider_checkout_id TEXT,
  plan_tier TEXT NOT NULL
    CHECK (plan_tier IN ('PRO_MONTHLY', 'PRO_ANNUAL', 'STUDIO_ENTERPRISE')),
  amount_minor_units INTEGER NOT NULL CHECK (amount_minor_units > 0),
  currency TEXT NOT NULL CHECK (length(currency) BETWEEN 3 AND 8),
  status TEXT NOT NULL
    CHECK (status IN ('PENDING', 'PAID', 'FAILED', 'REFUNDED', 'EXPIRED')),
  idempotency_key TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, idempotency_key),
  UNIQUE(provider, provider_checkout_id)
);

CREATE INDEX IF NOT EXISTS idx_audiocode_payment_orders_user_created
  ON payment_orders(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK (length(payload_sha256) = 64),
  processing_status TEXT NOT NULL DEFAULT 'RECEIVED'
    CHECK (processing_status IN ('RECEIVED', 'APPLIED', 'REJECTED')),
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TEXT,
  PRIMARY KEY(provider, provider_event_id)
);

CREATE TABLE IF NOT EXISTS device_seats (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  device_fingerprint_hash TEXT NOT NULL
    CHECK (length(device_fingerprint_hash) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  PRIMARY KEY(user_id, device_fingerprint_hash)
);

CREATE TABLE IF NOT EXISTS offline_license_leases (
  lease_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(subscription_id) ON DELETE CASCADE,
  device_fingerprint_hash TEXT NOT NULL
    CHECK (length(device_fingerprint_hash) = 64),
  signing_key_id TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_audiocode_leases_user_device
  ON offline_license_leases(user_id, device_fingerprint_hash, expires_at);

CREATE TABLE IF NOT EXISTS usage_events (
  event_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'APP_LAUNCH',
      'TRANSCRIPTION_COMPLETED',
      'EDIT_COMPLETED',
      'RENDER_COMPLETED',
      'EXPORT_COMPLETED'
    )),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 1000),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 604800000),
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 64),
  platform TEXT NOT NULL CHECK (length(platform) BETWEEN 1 AND 32),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_audiocode_usage_user_time
  ON usage_events(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audiocode_usage_type_time
  ON usage_events(event_type, created_at DESC);

CREATE TABLE IF NOT EXISTS error_reports (
  report_id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  error_code TEXT NOT NULL CHECK (length(error_code) BETWEEN 1 AND 96),
  component TEXT NOT NULL CHECK (length(component) BETWEEN 1 AND 64),
  severity TEXT NOT NULL
    CHECK (severity IN ('INFO', 'WARNING', 'ERROR', 'FATAL')),
  app_version TEXT NOT NULL CHECK (length(app_version) BETWEEN 1 AND 64),
  platform TEXT NOT NULL CHECK (length(platform) BETWEEN 1 AND 32),
  sanitized_message TEXT NOT NULL CHECK (length(sanitized_message) <= 2048),
  fingerprint TEXT CHECK (fingerprint IS NULL OR length(fingerprint) = 64),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audiocode_error_reports_time
  ON error_reports(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audiocode_error_reports_code_time
  ON error_reports(error_code, created_at DESC);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0001_platform_core');
