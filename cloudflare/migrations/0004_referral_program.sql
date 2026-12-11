-- AC-09-007: Referral data model (D1)
CREATE TABLE IF NOT EXISTS referral_codes (
  code TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY (owner_user_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS referral_attributions (
  attribution_id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  inviter_user_id TEXT NOT NULL,
  invitee_user_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (code) REFERENCES referral_codes(code),
  FOREIGN KEY (inviter_user_id) REFERENCES users(user_id),
  FOREIGN KEY (invitee_user_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS referral_reward_ledger (
  reward_id TEXT PRIMARY KEY,
  attribution_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  amount_minor_units INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING','GRANTED','REVERSED')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(attribution_id, order_id),
  FOREIGN KEY (attribution_id) REFERENCES referral_attributions(attribution_id)
);

CREATE INDEX IF NOT EXISTS idx_referral_codes_owner ON referral_codes(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_status ON referral_reward_ledger(status);

INSERT OR IGNORE INTO schema_migrations(version) VALUES ('0004_referral_program');
