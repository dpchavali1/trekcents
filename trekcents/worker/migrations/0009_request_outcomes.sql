-- Let upgraded phones reconcile requests that closed before outcome signals were introduced.
INSERT INTO changes (group_id, seq, entity_type, entity_id, revision)
SELECT r.group_id, g.next_seq + ROW_NUMBER() OVER (PARTITION BY r.group_id ORDER BY r.request_id) - 1,
  'request', r.request_id, 1
FROM change_requests r JOIN groups g ON g.group_id = r.group_id
WHERE r.status != 'pending' AND r.kind IN ('EXPENSE_CREATE', 'EXPENSE_RESTORE', 'EXPENSE_UPDATE', 'EXPENSE_DELETE', 'PARTICIPANT_CHANGE');
UPDATE groups SET next_seq = next_seq + (
  SELECT COUNT(*) FROM change_requests r WHERE r.group_id = groups.group_id AND r.status != 'pending'
    AND r.kind IN ('EXPENSE_CREATE', 'EXPENSE_RESTORE', 'EXPENSE_UPDATE', 'EXPENSE_DELETE', 'PARTICIPANT_CHANGE')
);
