import { parseDeleteGroup } from '../../src/domain/membershipCommands';
import { writeAudit } from './admin/audit';
import { OWNER, requireAccess } from './access';
import { parse } from './command';
import type { Env } from './env';
import { commandError } from './errors';
import { deleteGroupRows, groupDataCounts } from './groupData';
import { isConstraintError } from './webauth/fresh';

const MAX_PER_RUN = 5;

/**
 * Daily cron: deletes groups whose scheduled deletion (admin console, Phase 6) is due.
 *
 * The schedule is claimed in the same transaction that deletes the rows: the batch's first statement marks the schedule
 * 'done', and sets NULL instead (aborting the whole batch on NOT NULL) unless it is still 'scheduled' and due. So a
 * cancellation, or a cancel-and-reschedule, either commits first and the group survives untouched, or finds the schedule
 * already done and is refused. Nothing destructive runs before that point.
 *
 * Receipt objects go only after the rows are gone, so a bucket failure never leaves a live group with missing photos;
 * the bytes it strands are unreadable and the daily receipt cleanup sweeps them.
 */
export async function executeDueGroupDeletions(env: Env, now: number): Promise<{ deleted: number; failed: number; skipped: number }> {
  const due = await env.DB.prepare("SELECT group_id FROM group_deletions WHERE status = 'scheduled' AND execute_after <= ?1 ORDER BY execute_after LIMIT ?2")
    .bind(now, MAX_PER_RUN).all<{ group_id: string }>();
  let deleted = 0, failed = 0, skipped = 0;
  for (const { group_id: groupId } of due.results) {
    try {
      const keys = await env.DB.prepare('SELECT r2_key FROM receipts WHERE group_id = ?1').bind(groupId).all<{ r2_key: string }>();
      const counts = await groupDataCounts(env.DB, groupId);
      const claim = env.DB.prepare(`UPDATE group_deletions SET status = CASE WHEN status = 'scheduled' AND execute_after <= ?2 THEN 'done' ELSE NULL END,
        done_at = ?2, counts_json = ?3 WHERE group_id = ?1`).bind(groupId, now, JSON.stringify(counts));
      try {
        await deleteGroupRows(env.DB, groupId, [claim]);
      } catch (e) {
        if (!isConstraintError(e)) throw e;
        skipped++; // cancelled or rescheduled since the select: the group stays
        continue;
      }
      for (const k of keys.results) await env.RECEIPTS.delete(k.r2_key).catch(() => {});
      await writeAudit(env.DB, { adminId: null, role: null, action: 'maintenance.group-delete', targetType: 'group', targetId: groupId, after: counts }, now);
      deleted++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed, skipped };
}

/**
 * Owner-only hard delete of a group nobody else is in, for sample groups and throwaway ones. A group with any other
 * member (or a revoked one, whose history others may still care about) is refused: leaving it and the admin console's
 * scheduled deletion are the paths for those. Receipt objects go after the guarded delete, so a join racing the delete
 * can't cost a surviving group its receipts; the daily cleanup sweeps any bytes a bucket failure strands. The group's operations rows go with it, so a retry after success
 * finds no access and fails with ACCESS_DENIED; the caller treats that as already deleted.
 */
export async function deleteGroup(env: Env, uid: string, data: unknown, now: number): Promise<{ deleted: true }> {
  const req = parse(parseDeleteGroup, data);
  await requireAccess(env.DB, uid, req.groupId, OWNER);
  const others = await env.DB.prepare('SELECT 1 AS x FROM access WHERE group_id = ?1 AND uid <> ?2 LIMIT 1').bind(req.groupId, uid).first();
  if (others) throw commandError('failed-precondition', 'GROUP_HAS_MEMBERS', 'Only a group with no other members can be deleted.');
  const keys = await env.DB.prepare('SELECT r2_key FROM receipts WHERE group_id = ?1').bind(req.groupId).all<{ r2_key: string }>();
  const counts = await groupDataCounts(env.DB, req.groupId);
  // The checks above ran outside the batch: someone may have joined since, or the group may already be gone. This aborts the
  // delete (proposing NULL for a NOT NULL column, like accessGuard) unless the owner row is live and nobody else is in.
  const onlyOwner = env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by)
    SELECT ?1, ?2, 'owner', 0, CASE WHEN EXISTS (SELECT 1 FROM access WHERE group_id = ?1 AND uid = ?2 AND role = 'owner' AND revoked_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM access WHERE group_id = ?1 AND uid <> ?2) THEN 0 ELSE NULL END, 0, ?2
    WHERE true ON CONFLICT (group_id, uid) DO UPDATE SET revision = revision`).bind(req.groupId, uid);
  try {
    await deleteGroupRows(env.DB, req.groupId, [onlyOwner]);
  } catch (e) {
    if (!isConstraintError(e)) throw e;
    await requireAccess(env.DB, uid, req.groupId, OWNER); // group gone or owner changed: the usual answer
    throw commandError('failed-precondition', 'GROUP_HAS_MEMBERS', 'Only a group with no other members can be deleted.');
  }
  // Objects go only after the guarded delete committed, so a rejected delete never strips receipts from a surviving group.
  // A bucket failure here strands bytes nothing can read; the daily receipt cleanup sweeps them.
  for (const k of keys.results) await env.RECEIPTS.delete(k.r2_key).catch(() => {});
  await writeAudit(env.DB, { adminId: null, role: null, action: 'user.group-delete', targetType: 'group', targetId: req.groupId, after: counts }, now);
  return { deleted: true };
}
