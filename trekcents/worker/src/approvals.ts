// Who has to agree to a change (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md section 5). Kept apart from the
// request commands so expenses.ts can ask the question without importing them.
import { splitParticipantIds, type Participant } from '../../src/domain/allocate';
import { CREATOR_GRACE_MS } from '../../src/domain/membershipCommands';
import type { ExpenseDoc } from '../../src/domain/schema';
import { commandError } from './errors';
import { participantDoc, type ParticipantRow } from './docs';

// The live accounts behind these people. A person nobody is signed in as (a placeholder) is represented by the
// group's longest-standing owner, so their balance never changes with nobody's consent. People who already left
// have no account to ask. `exceptUid` (whoever is asking) is left out: they agree by asking.
export async function votersForParticipants(db: D1Database, groupId: string, pids: Iterable<string>, exceptUid: string | null): Promise<string[]> {
  const { results } = await db.prepare(`SELECT p.participant_id AS pid, p.claimed_by_uid AS uid, p.left_date AS left_date,
      a.uid AS live FROM participants p LEFT JOIN access a ON a.group_id = p.group_id AND a.uid = p.claimed_by_uid AND a.revoked_at IS NULL
      WHERE p.group_id = ?`).bind(groupId).all<{ pid: string; uid: string | null; left_date: string | null; live: string | null }>();
  const byPid = new Map(results.map((r) => [r.pid, r]));
  const out = new Set<string>();
  let standIn = false;
  for (const pid of pids) {
    const r = byPid.get(pid);
    if (!r || r.left_date != null) continue;
    if (r.live) out.add(r.live); else standIn = true;
  }
  if (standIn) {
    const owner = await db.prepare(`SELECT uid FROM access WHERE group_id = ? AND role = 'owner' AND revoked_at IS NULL ORDER BY joined_at, uid LIMIT 1`)
      .bind(groupId).first<{ uid: string }>();
    if (owner) out.add(owner.uid);
  }
  if (exceptUid) out.delete(exceptUid);
  return [...out].sort();
}

// People whose balance an expense (or the edited version of it) touches: the payer and everyone in the split.
export async function expenseVoters(db: D1Database, groupId: string, docs: ExpenseDoc[], actorUid: string): Promise<string[]> {
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const { results } = await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>();
  const people: Participant[] = results.map(participantDoc);
  const pids = new Set<string>();
  for (const d of docs) {
    pids.add(d.payerParticipantId);
    try {
      for (const id of splitParticipantIds(d, people, g!.start_date)) pids.add(id);
    } catch { /* an unreadable split can't name anyone */ }
  }
  return votersForParticipants(db, groupId, pids, actorUid);
}

// Groups that turned approval on need everyone affected to agree before an expense they share is changed or deleted.
// The author may still undo their own mistake in the first minutes.
export async function assertNoApprovalNeeded(db: D1Database, groupId: string, cur: ExpenseDoc, next: ExpenseDoc | null, actorUid: string, now: number) {
  const g = await db.prepare('SELECT approval_required FROM groups WHERE group_id = ?').bind(groupId).first<{ approval_required: number }>();
  if (!g?.approval_required) return;
  if (cur.createdByUid === actorUid && now - (cur.createdAt as number) <= CREATOR_GRACE_MS) return;
  if ((await expenseVoters(db, groupId, next ? [cur, next] : [cur], actorUid)).length === 0) return;
  throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'Everyone affected has to agree to this change.');
}
