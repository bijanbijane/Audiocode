-- D1 license-seat query support. Additive only; no user rows are rewritten.
-- Active lease scans filter by account, revocation and paid-period expiry,
-- then order by issuance time to preserve the PostgreSQL oldest-device eviction policy.
CREATE INDEX IF NOT EXISTS idx_audiocode_active_leases_user_expiry_issued
  ON offline_license_leases(user_id, revoked_at, expires_at, issued_at, device_fingerprint_hash);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0002_license_seat_index');
