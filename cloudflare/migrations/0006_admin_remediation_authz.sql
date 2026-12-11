-- Admin remediation: MFA secret storage, bootstrap grant ledger, audit head lock.
-- Additive / forward-only. Staging-first. No Production writes from this agent.

CREATE TABLE IF NOT EXISTS user_mfa_secrets (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  secret_base32 TEXT NOT NULL CHECK (length(secret_base32) BETWEEN 16 AND 128),
  enrolled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS admin_bootstrap_grants (
  grant_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  nonce_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'CONSUMED'
    CHECK (status IN ('CONSUMED', 'REVOKED')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id)
);

CREATE TABLE IF NOT EXISTS admin_audit_head (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  last_event_id TEXT,
  last_integrity_hash TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO admin_audit_head(singleton, last_event_id, last_integrity_hash)
VALUES (1, NULL, NULL);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0006_admin_remediation_authz');
