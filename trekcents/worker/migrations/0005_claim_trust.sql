-- Claim trust: invites may be bound to one person, a group may require owner approval of self-claims, and a
-- member's pending claim waits on their access row. All default to the old behaviour.
ALTER TABLE invites ADD COLUMN participant_id TEXT;
ALTER TABLE groups ADD COLUMN claim_approval INTEGER NOT NULL DEFAULT 0;
ALTER TABLE access ADD COLUMN pending_participant_id TEXT;
