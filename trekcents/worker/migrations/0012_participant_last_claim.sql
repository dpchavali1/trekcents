-- Identity isolation phase 1, item 1: removing access never frees an accounting identity. `last_claimed_by_uid` keeps the
-- account a participant was last bound to after `claimed_by_uid` is cleared (leave, removal, unlink); only that account
-- may bind it again. It is cleared only when a mistaken link to a participant with no ledger history is undone.
ALTER TABLE participants ADD COLUMN last_claimed_by_uid TEXT;

UPDATE participants SET last_claimed_by_uid = claimed_by_uid WHERE claimed_by_uid IS NOT NULL;
-- Earlier bindings, from the link audit (owner assignment, approved claims, self-links, bound invites).
UPDATE participants SET last_claimed_by_uid = (
  SELECT a.subject_id FROM audit a WHERE a.group_id = participants.group_id AND a.type IN ('ACCESS_LINKED', 'CLAIM_APPROVED')
    AND json_extract(a.after_json, '$.participantId') = participants.participant_id ORDER BY a.id DESC LIMIT 1)
WHERE claimed_by_uid IS NULL;
-- A departed member whose binding left no audit (a group creator): the account is unknown, so nobody may take it.
UPDATE participants SET last_claimed_by_uid = 'legacy-unknown' WHERE last_claimed_by_uid IS NULL AND left_date IS NOT NULL;

-- Every write that binds a participant records it here too, so no code path can forget.
CREATE TRIGGER participants_last_claim_insert AFTER INSERT ON participants WHEN NEW.claimed_by_uid IS NOT NULL
BEGIN
  UPDATE participants SET last_claimed_by_uid = NEW.claimed_by_uid WHERE group_id = NEW.group_id AND participant_id = NEW.participant_id;
END;
CREATE TRIGGER participants_last_claim_update AFTER UPDATE OF claimed_by_uid ON participants WHEN NEW.claimed_by_uid IS NOT NULL
BEGIN
  UPDATE participants SET last_claimed_by_uid = NEW.claimed_by_uid WHERE group_id = NEW.group_id AND participant_id = NEW.participant_id;
END;
