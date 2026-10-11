-- Revocable bearer tokens: every access token carries the device's auth_gen. Recovery advances it; deleting the device
-- row (account deletion, recovery of the throwaway identity) revokes its tokens too. Existing tokens carry no generation
-- and are read as 0, which matches every existing row, so nothing is signed out by this migration.
ALTER TABLE devices ADD COLUMN auth_gen INTEGER NOT NULL DEFAULT 0;
