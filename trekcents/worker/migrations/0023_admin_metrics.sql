-- Admin insights (docs/ADMIN_V2_PLAN.md, Phase 1). Additive only.

-- One row per UTC day per metric. Counts only (ADR-005 8): no content, no per-user figures. Written by the admin
-- Worker's daily cron; the day column is the UTC midnight in epoch milliseconds. Snapshot metrics (users, live groups)
-- are overwritten for the current day; event metrics (created per day) are written once the day is complete.
CREATE TABLE metrics_daily (
  day INTEGER NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (metric, day)
);

-- One row per cron job run, so "did cleanup run, and what did it do" is a query rather than a log search. `detail` is a
-- JSON object of counts. Pruned with the other admin retention (see retention.ts).
CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  detail TEXT NOT NULL
);
CREATE INDEX job_runs_job ON job_runs (job, started_at);
