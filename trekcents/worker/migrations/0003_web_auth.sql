-- Web sign-in (docs/WEB_PHASE0_PLAN.md section 4). uid is shared with devices.uid; a first web sign-in mints a new uid
-- and identities are never merged by email or name. CSRF tokens are derived (HMAC of the session id), so nothing is stored for them.
CREATE TABLE web_identities (
  identity_id TEXT PRIMARY KEY, provider TEXT NOT NULL CHECK (provider IN ('google', 'email')), provider_subject TEXT NOT NULL,
  uid TEXT NOT NULL, normalized_email TEXT, email_verified INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, last_login_at INTEGER NOT NULL, disabled_at INTEGER,
  UNIQUE (provider, provider_subject));
CREATE INDEX web_identities_uid ON web_identities (uid);

CREATE TABLE web_sessions (
  session_id_hash TEXT PRIMARY KEY, uid TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL, absolute_expires_at INTEGER NOT NULL, revoked_at INTEGER);
CREATE INDEX web_sessions_uid ON web_sessions (uid);

-- OAuth login state, 10 minutes, deleted on first use.
CREATE TABLE auth_flows (
  flow_id_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, nonce TEXT NOT NULL, pkce_verifier TEXT NOT NULL,
  return_to TEXT NOT NULL, mock_email TEXT, expires_at INTEGER NOT NULL);

CREATE TABLE email_codes (
  email_hash TEXT PRIMARY KEY, code_hash TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL, used_at INTEGER);
