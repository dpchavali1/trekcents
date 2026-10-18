-- Admin console foundation (ADR-005). Additive only; the consumer Worker never reads these tables.

-- One row per admin. google_sub is NULL until the admin's first sign-in, which binds the Google account whose verified
-- e-mail matches `email`; from then on the sub is the identity and the e-mail is only a label.
CREATE TABLE admin_users (
  admin_id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('SUPPORT_READONLY', 'SUPPORT_OPERATOR', 'OPERATIONS_ADMIN', 'SECURITY_ADMIN')),
  disabled_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

-- Server-side sessions. Only the SHA-256 of the cookie value is stored. `env` is the deployment that issued it.
CREATE TABLE admin_sessions (
  session_hash TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admin_users(admin_id),
  env TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  reauth_at INTEGER NOT NULL
);
CREATE INDEX admin_sessions_admin ON admin_sessions(admin_id);

-- Append-only audit log with a hash chain. The triggers stop bugs and casual edits, not a hostile deploy; the chain
-- (row_hash covers prev_hash) makes tampering detectable. UNIQUE(prev_hash) means two writers can never fork the chain.
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  admin_id TEXT,
  role TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  reason_code TEXT,
  reason_text TEXT CHECK (reason_text IS NULL OR length(reason_text) <= 200),
  before_json TEXT,
  after_json TEXT,
  request_id TEXT,
  prev_hash TEXT NOT NULL UNIQUE,
  row_hash TEXT NOT NULL
);
CREATE TRIGGER admin_audit_no_update BEFORE UPDATE ON admin_audit
BEGIN
  SELECT RAISE(ABORT, 'admin_audit is append-only');
END;
CREATE TRIGGER admin_audit_no_delete BEFORE DELETE ON admin_audit
BEGIN
  SELECT RAISE(ABORT, 'admin_audit is append-only');
END;

-- Idempotency keys for the destructive routes of later phases.
CREATE TABLE admin_idempotency (
  idem_key TEXT NOT NULL,
  admin_id TEXT NOT NULL,
  action TEXT NOT NULL,
  result_json TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (admin_id, idem_key)
);
