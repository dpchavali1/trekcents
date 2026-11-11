-- Binds an admin idempotency key to the request it was used for (canonical SHA-256 of action + fields), so the same key
-- with another target or payload is refused instead of replaying the first result. Rows written before this column have
-- NULL and are treated as a mismatch; they expire within 24 hours.
ALTER TABLE admin_idempotency ADD COLUMN request_hash TEXT;
