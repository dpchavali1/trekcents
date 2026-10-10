-- MoniSplit D1 schema (docs/CLOUDFLARE_PLAN.md 2.2). Timestamps are epoch millis.
CREATE TABLE devices (uid TEXT PRIMARY KEY, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, secret_hash TEXT NOT NULL);

CREATE TABLE groups (
  group_id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, currency_code TEXT NOT NULL, currency_exponent INTEGER NOT NULL,
  tz TEXT NOT NULL, start_date TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
  revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL, next_seq INTEGER NOT NULL DEFAULT 1);

CREATE TABLE participants (
  group_id TEXT NOT NULL, participant_id TEXT NOT NULL, display_name TEXT NOT NULL, effective_from TEXT NOT NULL,
  joining_policy TEXT NOT NULL, is_active INTEGER NOT NULL, claimed_by_uid TEXT, added_at INTEGER NOT NULL, added_by TEXT NOT NULL,
  revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (group_id, participant_id));

CREATE TABLE access (
  group_id TEXT NOT NULL, uid TEXT NOT NULL, role TEXT NOT NULL, linked_participant_id TEXT, joined_at INTEGER NOT NULL,
  invited_by TEXT, revoked_at INTEGER, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  PRIMARY KEY (group_id, uid));
CREATE INDEX access_uid ON access (uid);

CREATE TABLE expenses (
  group_id TEXT NOT NULL, expense_id TEXT NOT NULL, payer_participant_id TEXT NOT NULL, expense_date TEXT NOT NULL,
  category_id TEXT, receipt_id TEXT, deleted_at INTEGER, doc_json TEXT NOT NULL, revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL, created_by TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  client_operation_id TEXT, PRIMARY KEY (group_id, expense_id));
CREATE INDEX expenses_payer ON expenses (group_id, payer_participant_id, expense_date);
CREATE INDEX expenses_category ON expenses (group_id, category_id);

CREATE TABLE categories (
  group_id TEXT NOT NULL, category_id TEXT NOT NULL, label TEXT NOT NULL, label_norm TEXT NOT NULL, archived_at INTEGER,
  doc_json TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL,
  PRIMARY KEY (group_id, category_id));
CREATE TABLE category_overrides (
  group_id TEXT NOT NULL, override_id TEXT NOT NULL, doc_json TEXT NOT NULL, revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL, PRIMARY KEY (group_id, override_id));

CREATE TABLE receipts (
  group_id TEXT NOT NULL, receipt_id TEXT NOT NULL, expense_id TEXT, r2_key TEXT NOT NULL, status TEXT NOT NULL,
  byte_size INTEGER, sha256 TEXT, failure_code TEXT, doc_json TEXT NOT NULL, revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (group_id, receipt_id));

CREATE TABLE invites (
  invite_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, role TEXT NOT NULL, created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER);
CREATE INDEX invites_group ON invites (group_id);
CREATE TABLE legacy_map (code TEXT PRIMARY KEY, group_id TEXT NOT NULL, revoked_at INTEGER);

CREATE TABLE operations (
  group_id TEXT NOT NULL, operation_id TEXT NOT NULL, uid TEXT NOT NULL, type TEXT NOT NULL, request_hash TEXT NOT NULL,
  result_revision INTEGER, result_json TEXT, completed_at INTEGER NOT NULL, PRIMARY KEY (group_id, operation_id));

CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, seq INTEGER, type TEXT NOT NULL, actor_uid TEXT NOT NULL,
  at INTEGER NOT NULL, subject_id TEXT, before_json TEXT, after_json TEXT);
CREATE INDEX audit_group ON audit (group_id, id);

CREATE TABLE rate_limits (key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);

CREATE TABLE changes (
  group_id TEXT NOT NULL, seq INTEGER NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, revision INTEGER NOT NULL,
  PRIMARY KEY (group_id, seq));
