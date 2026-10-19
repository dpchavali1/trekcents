-- Guest balance links: a public, read-only, revocable page showing a group's balances to someone who has not
-- installed MoniSplit. Like invites, only the SHA-256 of the 128-bit token is stored. Additive only: dropping the
-- table (or turning the guestLinks flag off) removes the feature and nothing else depends on it.
CREATE TABLE guest_links (
  link_id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX guest_links_group ON guest_links(group_id, created_at);
