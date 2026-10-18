import { writeAudit } from './admin/audit';
import type { Env } from './env';
import { deleteGroupRows, groupDataCounts } from './groupData';

const MAX_PER_RUN = 5;

/**
 * Daily cron: deletes groups whose scheduled deletion (admin console, Phase 6) is due. Receipt objects go first; if
 * the bucket fails the group stays scheduled and the next run retries, so no object is ever orphaned by a half-done delete.
 */
export async function executeDueGroupDeletions(env: Env, now: number): Promise<{ deleted: number; failed: number }> {
  const due = await env.DB.prepare("SELECT group_id FROM group_deletions WHERE status = 'scheduled' AND execute_after <= ?1 ORDER BY execute_after LIMIT ?2")
    .bind(now, MAX_PER_RUN).all<{ group_id: string }>();
  let deleted = 0, failed = 0;
  for (const { group_id: groupId } of due.results) {
    try {
      const keys = await env.DB.prepare('SELECT r2_key FROM receipts WHERE group_id = ?1').bind(groupId).all<{ r2_key: string }>();
      for (const k of keys.results) await env.RECEIPTS.delete(k.r2_key);
      const counts = await groupDataCounts(env.DB, groupId);
      await deleteGroupRows(env.DB, groupId);
      await env.DB.prepare("UPDATE group_deletions SET status = 'done', done_at = ?2, counts_json = ?3 WHERE group_id = ?1 AND status = 'scheduled'")
        .bind(groupId, now, JSON.stringify(counts)).run();
      await writeAudit(env.DB, { adminId: null, role: null, action: 'maintenance.group-delete', targetType: 'group', targetId: groupId, after: counts }, now);
      deleted++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed };
}
