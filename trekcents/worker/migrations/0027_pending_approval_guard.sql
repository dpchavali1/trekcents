-- Prevent new duplicate pending approvals and allow older duplicates to resolve as filed.
-- Updates and deletes compete for the same live expense. Create and restore are separate
-- because a restore can be filed while an older update of the now-deleted expense is still open.
CREATE INDEX change_requests_pending_subject ON change_requests (group_id, subject_id, kind)
  WHERE status = 'pending' AND subject_id IS NOT NULL;

CREATE TRIGGER change_requests_unique_pending_subject
BEFORE INSERT ON change_requests
WHEN NEW.status = 'pending' AND NEW.subject_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM change_requests
  WHERE group_id = NEW.group_id AND subject_id = NEW.subject_id AND subject_id IS NOT NULL AND status = 'pending'
  AND (
    (kind = NEW.kind AND NEW.kind IN ('EXPENSE_CREATE', 'EXPENSE_RESTORE', 'PARTICIPANT_CHANGE'))
    OR (kind IN ('EXPENSE_UPDATE', 'EXPENSE_DELETE') AND NEW.kind IN ('EXPENSE_UPDATE', 'EXPENSE_DELETE'))
  )
)
BEGIN
  SELECT RAISE(ABORT, 'pending subject constraint');
END;
