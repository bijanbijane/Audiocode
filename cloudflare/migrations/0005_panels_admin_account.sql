-- AudioCode panels: account profile extensions + System Admin RBAC + audit +
-- support/notifications/incidents. No audio, transcript, project, or model blobs.

CREATE TABLE IF NOT EXISTS account_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) BETWEEN 1 AND 128),
  locale TEXT NOT NULL DEFAULT 'fa' CHECK (locale IN ('fa', 'en')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Tehran' CHECK (length(timezone) BETWEEN 1 AND 64),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS system_admin_memberships (
  membership_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'SUPER_ADMIN',
    'PLATFORM_ADMIN',
    'SUPPORT_ADMIN',
    'BILLING_ADMIN',
    'SECURITY_ADMIN',
    'ANALYST',
    'OPERATIONS_ADMIN'
  )),
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  scope TEXT NOT NULL DEFAULT 'GLOBAL' CHECK (scope IN ('GLOBAL', 'STAGING', 'PRODUCTION')),
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  granted_by TEXT REFERENCES users(user_id),
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT,
  revoked_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_system_admin_memberships_user_status
  ON system_admin_memberships(user_id, status, role);

CREATE TABLE IF NOT EXISTS admin_grant_requests (
  request_id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  target_user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('GRANT', 'REVOKE')),
  proposed_role TEXT NOT NULL CHECK (proposed_role IN (
    'SUPER_ADMIN',
    'PLATFORM_ADMIN',
    'SUPPORT_ADMIN',
    'BILLING_ADMIN',
    'SECURITY_ADMIN',
    'ANALYST',
    'OPERATIONS_ADMIN'
  )),
  scope TEXT NOT NULL DEFAULT 'GLOBAL' CHECK (scope IN ('GLOBAL', 'STAGING', 'PRODUCTION')),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 8 AND 1024),
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  approver_id TEXT REFERENCES users(user_id),
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_admin_grant_requests_status_time
  ON admin_grant_requests(status, requested_at DESC);

CREATE TABLE IF NOT EXISTS admin_audit_events (
  event_id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor_id TEXT REFERENCES users(user_id) ON DELETE SET NULL,
  actor_role TEXT,
  capability TEXT NOT NULL CHECK (length(capability) BETWEEN 1 AND 96),
  target_type TEXT NOT NULL CHECK (length(target_type) BETWEEN 1 AND 64),
  target_id TEXT CHECK (target_id IS NULL OR length(target_id) BETWEEN 1 AND 128),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 96),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 1024),
  outcome TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'FAILED')),
  request_id TEXT NOT NULL,
  safe_metadata_json TEXT NOT NULL DEFAULT '{}',
  integrity_prev TEXT,
  integrity_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_events_time
  ON admin_audit_events(occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_events_actor_time
  ON admin_audit_events(actor_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS support_cases (
  case_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (
    'ACCOUNT', 'BILLING', 'LICENSE', 'TECHNICAL', 'PRIVACY', 'OTHER'
  )),
  priority TEXT NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  status TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PENDING_USER', 'PENDING_AGENT', 'RESOLVED', 'CLOSED')),
  assigned_to TEXT REFERENCES users(user_id),
  subject TEXT NOT NULL CHECK (length(subject) BETWEEN 3 AND 200),
  sanitized_description TEXT NOT NULL CHECK (length(sanitized_description) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_support_cases_user_updated
  ON support_cases(user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_support_cases_status_updated
  ON support_cases(status, updated_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  message_id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES support_cases(case_id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  visibility TEXT NOT NULL DEFAULT 'CUSTOMER'
    CHECK (visibility IN ('CUSTOMER', 'INTERNAL')),
  message_text_sanitized TEXT NOT NULL CHECK (length(message_text_sanitized) BETWEEN 1 AND 4000),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_support_messages_case_time
  ON support_messages(case_id, created_at ASC);

CREATE TABLE IF NOT EXISTS notifications (
  notification_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (
    'SECURITY', 'BILLING', 'PRODUCT', 'SUPPORT', 'SYSTEM'
  )),
  severity TEXT NOT NULL DEFAULT 'INFO'
    CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  body_sanitized TEXT NOT NULL CHECK (length(body_sanitized) BETWEEN 1 AND 2000),
  target_route TEXT CHECK (target_route IS NULL OR length(target_route) <= 200),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  read_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN (
    'SECURITY', 'BILLING', 'PRODUCT', 'SUPPORT', 'SYSTEM'
  )),
  channel TEXT NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'EMAIL')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, category, channel)
);

CREATE TABLE IF NOT EXISTS admin_incidents (
  incident_id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  severity TEXT NOT NULL CHECK (severity IN ('SEV1', 'SEV2', 'SEV3', 'SEV4')),
  state TEXT NOT NULL DEFAULT 'DETECTED'
    CHECK (state IN ('DETECTED', 'ACKNOWLEDGED', 'MITIGATING', 'RESOLVED', 'CLOSED')),
  owner_id TEXT REFERENCES users(user_id),
  environment TEXT NOT NULL DEFAULT 'STAGING'
    CHECK (environment IN ('STAGING', 'PRODUCTION', 'GLOBAL')),
  detected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  acknowledged_at TEXT,
  resolved_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
);

CREATE INDEX IF NOT EXISTS idx_admin_incidents_state_time
  ON admin_incidents(state, detected_at DESC);

CREATE TABLE IF NOT EXISTS analytics_daily_rollups (
  date TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  metric_id TEXT NOT NULL CHECK (length(metric_id) BETWEEN 1 AND 64),
  dimensions_json TEXT NOT NULL DEFAULT '{}',
  numerator REAL,
  denominator REAL,
  value REAL,
  source_as_of TEXT NOT NULL,
  PRIMARY KEY (date, timezone, metric_id, dimensions_json)
);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0005_panels_admin_account');
