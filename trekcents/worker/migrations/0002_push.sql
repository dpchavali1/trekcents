-- FCM device tokens (docs/PROGRESS.md, push notifications). One phone can hold several uids over time; a token is unique.
CREATE TABLE push_tokens (
  token TEXT PRIMARY KEY, uid TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX push_tokens_uid ON push_tokens (uid);
