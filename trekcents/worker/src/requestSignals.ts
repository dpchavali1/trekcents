import type { RequestStatus } from '../../src/domain/membershipCommands';

// Every outbox-backed request publishes its outcome, atomically with the mutation or closure.
export const SYNC_REQUEST_KINDS = "('EXPENSE_CREATE', 'EXPENSE_RESTORE', 'EXPENSE_UPDATE', 'EXPENSE_DELETE', 'PARTICIPANT_CHANGE')";
export const resolvedSignal = (db: D1Database, requestId: string, status: RequestStatus) => [
  db.prepare(`INSERT INTO changes (group_id, seq, entity_type, entity_id, revision)
      SELECT r.group_id, g.next_seq, 'request', r.request_id, 1 FROM change_requests r JOIN groups g ON g.group_id = r.group_id
      WHERE r.request_id = ? AND r.status = ? AND r.kind IN ${SYNC_REQUEST_KINDS}`).bind(requestId, status),
  db.prepare(`UPDATE groups SET next_seq = next_seq + 1
      WHERE group_id = (SELECT group_id FROM change_requests WHERE request_id = ? AND status = ? AND kind IN ${SYNC_REQUEST_KINDS})`).bind(requestId, status),
];
