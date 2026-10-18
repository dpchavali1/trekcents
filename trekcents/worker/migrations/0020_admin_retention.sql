-- Admin retention (ADR-005 11, privacy policy "Support and administration"). The audit log stays append-only, with one
-- exception: a row may be deleted once it is older than 730 days (2 years). The age is checked in the database itself, so
-- a bug or a wrong clock in the purge job still cannot remove recent history. Deleting from the oldest end leaves the
-- hash chain intact from the first remaining row (its prev_hash simply points at a row that no longer exists).
DROP TRIGGER admin_audit_no_delete;
CREATE TRIGGER admin_audit_no_delete BEFORE DELETE ON admin_audit
WHEN OLD.ts > (unixepoch() * 1000 - 730 * 86400000)
BEGIN
  SELECT RAISE(ABORT, 'admin_audit is append-only');
END;
