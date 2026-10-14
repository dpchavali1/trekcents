-- In-app settlement requests (spec section 11.2). Informational only: a row never touches balances, the change feed or
-- expenses, so older clients never see it. Only a recorded repayment changes accounting. Gated by FEATURES_ON settlementRequests.
CREATE TABLE settlement_requests (
  group_id TEXT NOT NULL, request_id TEXT NOT NULL,
  from_participant_id TEXT NOT NULL, to_participant_id TEXT NOT NULL,
  requester_uid TEXT NOT NULL, recipient_uid TEXT NOT NULL,
  currency_code TEXT NOT NULL, amount_minor INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'DISMISSED', 'SUPERSEDED')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, request_id));
-- At most one open request per pair; a newer one supersedes the older in the same batch.
CREATE UNIQUE INDEX settlement_requests_open ON settlement_requests (group_id, from_participant_id, to_participant_id) WHERE status = 'OPEN';
CREATE INDEX settlement_requests_recipient ON settlement_requests (recipient_uid, status);
CREATE INDEX settlement_requests_requester ON settlement_requests (requester_uid, status);
