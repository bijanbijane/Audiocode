-- 0007_admin_rbac_users_role.sql
-- Adds backend-enforced Admin RBAC source of truth on users.role.
-- Default USER preserves existing rows. ADMIN is set only via operational UPDATE.
-- AP-D2 / ADR-ANALYTICS-002. Do not apply to Production without separate approval.

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'USER';

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0007_admin_rbac_users_role');
