-- Admin support operations (ADR-005, Phase 4). Additive only; the consumer Worker never reads these tables.

-- Lightweight internal cases. `summary` and event notes are short free text that the console tells operators not to fill
-- with private content; they are capped here as well. account_uid / group_id are ids only.
CREATE TABLE support_cases (
  case_ref INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL CHECK (category IN ('sign-in', 'account-recovery', 'invite', 'sync', 'receipt', 'notification', 'deletion', 'membership', 'settlement', 'other')),
  status TEXT NOT NULL CHECK (status IN ('open', 'waiting', 'closed')),
  summary TEXT NOT NULL CHECK (length(summary) <= 200),
  account_uid TEXT,
  group_id TEXT,
  opened_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX support_cases_status ON support_cases(status, updated_at);

-- Append-only by convention (no route updates or deletes an event); the admin_audit chain is the tamper-evident record.
CREATE TABLE support_case_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_ref INTEGER NOT NULL REFERENCES support_cases(case_ref),
  ts INTEGER NOT NULL,
  admin_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opened', 'note', 'status', 'action')),
  note TEXT CHECK (note IS NULL OR length(note) <= 280)
);
CREATE INDEX support_case_events_case ON support_case_events(case_ref, id);
