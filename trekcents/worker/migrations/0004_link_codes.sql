-- Account linking (docs/ACCOUNT_LINKING_PLAN.md). A phone mints a short-lived, single-use code; only its hash is stored.
-- used_at is 0 until redeemed so the redeeming batch can abort on a second use (CASE ... ELSE NULL into a NOT NULL column).
CREATE TABLE link_codes (
  code_hash TEXT PRIMARY KEY, uid TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX link_codes_uid ON link_codes (uid);
