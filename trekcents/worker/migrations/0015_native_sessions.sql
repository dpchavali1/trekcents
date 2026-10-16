-- Native sessions (identity isolation 2.1): a phone signed in with a login method (email code today) holds a session, not
-- a device secret. The refresh secret rotates on every use and only its digest is stored; presenting the previous one
-- again means it was copied, so the session is revoked. 90 days idle, no absolute limit. session_id is not secret: it
-- travels in access tokens as `sid`.
CREATE TABLE native_sessions (
  session_id TEXT PRIMARY KEY, uid TEXT NOT NULL, auth_method TEXT NOT NULL,
  refresh_hash TEXT NOT NULL, prev_refresh_hash TEXT,
  created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL, idle_expires_at INTEGER NOT NULL, revoked_at INTEGER);
CREATE INDEX native_sessions_uid ON native_sessions (uid);
