-- Admin maintenance (ADR-005, Phase 6). Additive only.

-- A locked account is refused by the consumer Worker on every authenticated request (resolvePrincipal). Unlocking deletes
-- the row; the admin_audit chain keeps the history.
CREATE TABLE account_locks (
  uid TEXT PRIMARY KEY,
  locked_at INTEGER NOT NULL,
  locked_by TEXT NOT NULL,
  reason_code TEXT NOT NULL
);

-- Scheduled group deletion. The admin Worker schedules and cancels; the consumer Worker's daily cron executes (it alone
-- holds the receipts bucket). A group is only deleted once execute_after has passed and the row is still 'scheduled'.
CREATE TABLE group_deletions (
  group_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('scheduled', 'cancelled', 'done')),
  scheduled_by TEXT NOT NULL,
  scheduled_at INTEGER NOT NULL,
  execute_after INTEGER NOT NULL,
  reason_code TEXT NOT NULL,
  cancelled_at INTEGER,
  done_at INTEGER,
  counts_json TEXT
);
CREATE INDEX group_deletions_due ON group_deletions(status, execute_after);
