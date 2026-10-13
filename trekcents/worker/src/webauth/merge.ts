import { participantBalance } from '../approvals';
import { auditStmt, changeStmts, guardedBump, type ChangeRef } from '../command';
import { commandError } from '../errors';
import { resolvedSignal, SYNC_REQUEST_KINDS } from '../requestSignals';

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
  const closing = (await db.prepare(`SELECT request_id FROM change_requests WHERE status = 'pending' AND kind IN ${SYNC_REQUEST_KINDS}
      AND ((group_id IN (SELECT value FROM json_each(?2)) AND ${NAMES_FROM})
        OR (json_extract(payload_json, '$.bound') IS NOT NULL AND (requested_by = ?1 OR request_id IN (SELECT request_id FROM change_request_votes WHERE uid = ?1))))`)
    .bind(from, sharedList).all<{ request_id: string }>()).results;

  // In a group both identities belong to, `from`'s membership is dropped. Never let that abandon an obligation or the group's
  // last owner: a claimed person with a balance blocks the merge (settle first, as for any other departure), and an owner
  // being folded into a non-owner hands the ownership to the identity that stays.
  const keepOwner: D1PreparedStatement[] = [];
  // Each shared group's sequence is read BEFORE any balance/authority read that authorizes the merge, and that same value is
  // written back in the final batch: a ledger write landing in between collides on (group_id, seq) and aborts the batch.
  const seqs = new Map<string, number>();
  for (const groupId of shared) {
    const sg = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
    if (sg) seqs.set(groupId, sg.next_seq);
    if (sg) keepOwner.push(db.prepare('UPDATE groups SET next_seq = CASE WHEN next_seq = ? THEN next_seq ELSE NULL END WHERE group_id = ?')
      .bind(sg.next_seq, groupId));
    type Held = { role: string; revision: number; revoked_at: number | null };
    const held = (uid: string) => db.prepare('SELECT role, revision, revoked_at FROM access WHERE group_id = ? AND uid = ?').bind(groupId, uid).first<Held>();
    const [mine, kept] = [await held(from), await held(to)];
    if (mine && mine.revoked_at == null) {
      for (const c of claimed.filter((x) => x.group_id === groupId)) {
        const balanceMinor = await participantBalance(db, groupId, c.participant_id);
        if (balanceMinor !== 0) {
          const grp = await db.prepare('SELECT currency_code, name FROM groups WHERE group_id = ?').bind(groupId).first<{ currency_code: string; name: string }>();
          throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle the balance in a shared group before merging accounts.', { balanceMinor, currencyCode: grp?.currency_code, groupName: grp?.name });
        }
      }
    }
    // Both membership rows were read to authorize this merge; a change to either since then aborts the batch.
    if (mine) keepOwner.push(guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', mine.revision, mine.revision + 1, [groupId, from]));
    const ownerHandover = mine?.revoked_at == null && mine?.role === 'owner' && kept && kept.role !== 'owner';
    if (kept && !ownerHandover) keepOwner.push(guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', kept.revision, kept.revision, [groupId, to]));
    if (ownerHandover) {
      if (kept!.revoked_at != null) throw commandError('failed-precondition', 'OWNER_MUST_TRANSFER', 'Hand the group to someone else first.');
      keepOwner.push(guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', kept!.revision, kept!.revision + 1, [groupId, to], "role = 'owner', updated_at = ?, updated_by = ?", [now, to]),
        auditStmt(db, { groupId, type: 'OWNER_TRANSFERRED', actorUid: to, at: now, subjectId: to, before: { owner: from }, after: { owner: to, kind: 'ACCOUNT_MERGE' } }));
    }
  }
  const inShared = 'group_id IN (SELECT value FROM json_each(?2))';

  const stmts: D1PreparedStatement[] = [...keepOwner];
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
    const g = seqs.has(groupId) ? { next_seq: seqs.get(groupId)! }
      : await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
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
  // Publish after the claim feed rows have advanced each group's sequence.
  for (const r of closing) stmts.push(...resolvedSignal(db, r.request_id, 'stale'));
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
