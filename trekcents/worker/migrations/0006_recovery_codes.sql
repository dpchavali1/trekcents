-- Account recovery: a signed-in web account mints a short-lived, single-use code; a fresh install redeems it and takes over
-- that account's uid. Only the hash is stored. used_at is 0 until redeemed so the redeeming batch can abort on a second use.
CREATE TABLE recovery_codes (
  code_hash TEXT PRIMARY KEY, uid TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX recovery_codes_uid ON recovery_codes (uid);
