import { changeStmts, guardedBump, type ChangeRef } from '../command';

// Folding one identity (`from`, retired) into another (`to`, kept). Where both belong to a group, `to`'s own membership
// wins and `from`'s is dropped; elsewhere `from`'s membership, claims and pending votes move to `to`.
//
// Pending change requests are reconciled in the same batch so nobody is left unable to answer, or answering for, a uid
// that no longer signs in:
//  - a vote row of `from` moves to `to` (or is dropped when `to` already has its own row for that request);
//  - in a group only `from` was in, a request's requester, removal subject, ownership successor and previous owner move to `to`;
//  - in a shared group, a request that names `from` in any of those roles is closed as stale (ACCOUNT_MERGED), because
//    the person it was about no longer exists as a separate party;
//  - an expense or participant approval is bound to a hash of the exact accounts that must agree, so one that `from` took
//    part in is closed as stale (ACCOUNT_MERGED) too and has to be sent again; the same goes for the rest of the group.
// Claim changes bump the participant's revision and write a feed row, so other clients refresh their identity mapping.
// Revision guards and the per-group feed sequence abort the whole batch if anything moved after we read it.
const NAMES_FROM = `(requested_by = ?1 OR (kind IN ('REMOVAL', 'OWNER_TRANSFER', 'OWNER_TAKEOVER') AND subject_id = ?1)
  OR json_extract(payload_json, '$.successorUid') = ?1 OR json_extract(payload_json, '$.fromUid') = ?1)`;

export async function mergeIdentityStatements(db: D1Database, from: string, to: string, now: number): Promise<D1PreparedStatement[]> {
  const sharedRows = (await db.prepare('SELECT group_id FROM access WHERE uid = ?1 AND group_id IN (SELECT group_id FROM access WHERE uid = ?2)')
    .bind(from, to).all<{ group_id: string }>()).results;
  const shared = new Set(sharedRows.map((r) => r.group_id));
  const claimed = (await db.prepare('SELECT group_id, participant_id, revision FROM participants WHERE claimed_by_uid = ?').bind(from)
    .all<{ group_id: string; participant_id: string; revision: number }>()).results;
  const accessRows = (await db.prepare('SELECT group_id, revision FROM access WHERE uid = ?').bind(from).all<{ group_id: string; revision: number }>()).results;
  const sharedList = JSON.stringify([...shared]);
  const inShared = 'group_id IN (SELECT value FROM json_each(?2))';

  const stmts: D1PreparedStatement[] = [];
  // 1. Close requests that name `from` in a group `to` is already in (audit rows first, while they are still pending).
  stmts.push(
    db.prepare(`INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
      SELECT group_id, NULL, 'REQUEST_STALE', ?3, ?4, request_id, NULL, '{"reason":"ACCOUNT_MERGED"}' FROM change_requests
      WHERE status = 'pending' AND ${inShared} AND ${NAMES_FROM}`).bind(from, sharedList, to, now),
    db.prepare(`UPDATE change_requests SET status = 'stale', resolved_at = ?3 WHERE status = 'pending' AND ${inShared} AND ${NAMES_FROM}`).bind(from, sharedList, now),
  );
  const BOUND_WITH_FROM = `status = 'pending' AND json_extract(payload_json, '$.bound') IS NOT NULL
    AND (requested_by = ?1 OR request_id IN (SELECT request_id FROM change_request_votes WHERE uid = ?1))`;
  stmts.push(
    db.prepare(`INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
      SELECT group_id, NULL, 'REQUEST_STALE', ?2, ?3, request_id, NULL, '{"reason":"ACCOUNT_MERGED"}' FROM change_requests WHERE ${BOUND_WITH_FROM}`).bind(from, to, now),
    db.prepare(`UPDATE change_requests SET status = 'stale', resolved_at = ?2 WHERE ${BOUND_WITH_FROM}`).bind(from, now),
  );
  // 2. Votes: move `from`'s rows to `to`; a row that collides with `to`'s own is dropped.
  const pendingIds = "request_id IN (SELECT request_id FROM change_requests WHERE status = 'pending')";
  stmts.push(
    db.prepare(`UPDATE OR IGNORE change_request_votes SET uid = ?2 WHERE uid = ?1 AND ${pendingIds}`).bind(from, to),
    db.prepare(`DELETE FROM change_request_votes WHERE uid = ?1 AND ${pendingIds}`).bind(from),
  );
  // 3. Remaining pending requests (only in groups `from` alone was in) now belong to `to`.
  const pending = "status = 'pending'";
  stmts.push(
    db.prepare(`UPDATE change_requests SET requested_by = ?2 WHERE requested_by = ?1 AND ${pending}`).bind(from, to),
    db.prepare(`UPDATE change_requests SET subject_id = ?2 WHERE subject_id = ?1 AND kind IN ('REMOVAL', 'OWNER_TRANSFER', 'OWNER_TAKEOVER') AND ${pending}`).bind(from, to),
    db.prepare(`UPDATE change_requests SET payload_json = json_set(payload_json, '$.successorUid', ?2) WHERE json_extract(payload_json, '$.successorUid') = ?1 AND ${pending}`).bind(from, to),
    db.prepare(`UPDATE change_requests SET payload_json = json_set(payload_json, '$.fromUid', ?2) WHERE json_extract(payload_json, '$.fromUid') = ?1 AND ${pending}`).bind(from, to),
  );
  // 4. Participant claims (revision-guarded) and the feed rows that announce them.
  const byGroup = new Map<string, typeof claimed>();
  for (const c of claimed) byGroup.set(c.group_id, [...(byGroup.get(c.group_id) ?? []), c]);
  for (const [groupId, rows] of byGroup) {
    const g = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
    if (!g) continue;
    const owner = shared.has(groupId) ? null : to;
    const refs: ChangeRef[] = [];
    for (const r of rows) {
      stmts.push(guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', r.revision, r.revision + 1, [groupId, r.participant_id],
        'claimed_by_uid = ?, updated_at = ?, updated_by = ?', [owner, now, to]));
      refs.push({ entityType: 'participant', entityId: r.participant_id, revision: r.revision + 1 });
    }
    stmts.push(...changeStmts(db, groupId, g.next_seq, refs));
  }
  // 5. Access: `from`'s membership moves to `to`, or is dropped where `to` is already a member.
  stmts.push(db.prepare(`DELETE FROM access WHERE uid = ?1 AND ${inShared}`).bind(from, sharedList));
  for (const a of accessRows.filter((r) => !shared.has(r.group_id))) {
    stmts.push(guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', a.revision, a.revision + 1, [a.group_id, from], 'uid = ?, updated_at = ?, updated_by = ?', [to, now, to]));
  }
  return stmts;
}

export function isConstraintError(e: unknown): boolean {
  return e instanceof Error && /constraint|SQLITE_/i.test(e.message);
}

/** The merge races other writers through its guards; retry the whole read-then-write a few times before giving up. */
export async function retryMerge<T>(attempt: () => Promise<T>, onExhausted: () => Error): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await attempt();
    } catch (e) {
      if (!isConstraintError(e) || 'code' in (e as object)) throw e;
      if (i >= 3) throw onExhausted();
    }
  }
}
