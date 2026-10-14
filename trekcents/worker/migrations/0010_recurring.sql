-- Recurring-expense templates (roadmap G, docs/RECURRING_PLAN.md). Occurrences are ordinary expenses.
CREATE TABLE recurring (group_id TEXT NOT NULL, recurring_id TEXT NOT NULL, archived_at INTEGER,
  doc_json TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  PRIMARY KEY (group_id, recurring_id));
