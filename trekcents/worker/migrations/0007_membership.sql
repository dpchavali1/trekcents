-- Membership and conflict resolution (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md): change requests that need
-- other people's consent, how a member left, and when a person stopped sharing automatically.
CREATE TABLE change_requests (
  request_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, kind TEXT NOT NULL, subject_id TEXT, requested_by TEXT NOT NULL,
  status TEXT NOT NULL, expires_at INTEGER NOT NULL, payload_json TEXT NOT NULL, created_at INTEGER NOT NULL,
  resolved_at INTEGER, reminders INTEGER NOT NULL DEFAULT 0);
CREATE INDEX change_requests_group ON change_requests (group_id, status);
CREATE TABLE change_request_votes (
  request_id TEXT NOT NULL, uid TEXT NOT NULL, vote TEXT, voted_at INTEGER, PRIMARY KEY (request_id, uid));
CREATE INDEX change_request_votes_uid ON change_request_votes (uid);
ALTER TABLE access ADD COLUMN left_at INTEGER;
ALTER TABLE access ADD COLUMN removed_by TEXT;
ALTER TABLE participants ADD COLUMN left_date TEXT;
ALTER TABLE groups ADD COLUMN approval_required INTEGER NOT NULL DEFAULT 0;
