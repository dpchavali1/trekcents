import { commandError } from '../errors';
import { sha256Hex } from '../crypto';
import { deleteOrphanStmts, groupDataCounts, orphanGroupCounts } from '../groupData';
import { parseAction, requireRecentAuth, runAdminAction } from './actions';
import { writeAudit } from './audit';
import type { AdminSession } from './auth';
import type { AdminEnv } from './env';
import { recordJob } from './metrics';
import { purgeExpired } from './retention';

const UID = /^[A-Za-z0-9_-]{8,64}$/;
const GROUP_ID = /^[A-Za-z0-9_-]{4,64}$/;
/** Time to change your mind: a scheduled deletion can be cancelled until this has passed. */
export const DELETION_GRACE_MS = 7 * 86_400_000;

const groupParam = (v: unknown) => {
  if (typeof v !== 'string' || !GROUP_ID.test(v)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid group id.');
  return v;
};
const uidParam = (v: unknown) => {
  if (typeof v !== 'string' || !UID.test(v)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid uid.');
  return v;
};

interface DeletionRow { group_id: string; status: string; scheduled_at: number; execute_after: number; reason_code: string; cancelled_at: number | null; done_at: number | null }
const shape = (r: DeletionRow) => ({ groupId: r.group_id, status: r.status, scheduledAt: r.scheduled_at, executeAfter: r.execute_after, reasonCode: r.reason_code, cancelledAt: r.cancelled_at, doneAt: r.done_at });

/** Dry run: what a deletion would remove, and where the group stands. Writes nothing. */
export async function previewGroupDeletion(env: AdminEnv, groupId: string, now: number) {
  groupParam(groupId);
  const [counts, row] = await Promise.all([
    groupDataCounts(env.DB, groupId),
    env.DB.prepare('SELECT * FROM group_deletions WHERE group_id = ?').bind(groupId).first<DeletionRow>(),
  ]);
  if (!counts.groups) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  return { groupId, counts, schedule: row ? shape(row) : null, wouldExecuteAfter: now + DELETION_GRACE_MS };
}

export async function listGroupDeletions(env: AdminEnv) {
  const { results } = await env.DB.prepare("SELECT * FROM group_deletions ORDER BY CASE status WHEN 'scheduled' THEN 0 ELSE 1 END, scheduled_at DESC LIMIT 50").all<DeletionRow>();
  return { deletions: results.map(shape) };
}

const accountRef = async (uid: string) => (await sha256Hex(uid)).slice(0, 16);

/** The typed confirmation is the group id itself, and the admin must have signed in recently. The group is deleted 7 days later by the consumer cron. */
export async function scheduleGroupDeletion(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const groupId = groupParam(body.groupId);
  const a = parseAction(body, groupId);
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, 'group.delete.schedule', now, requestId, async () => {
    const counts = await groupDataCounts(env.DB, groupId);
    if (!counts.groups) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
    const prev = await env.DB.prepare('SELECT status FROM group_deletions WHERE group_id = ?').bind(groupId).first<{ status: string }>();
    // A cancelled row may be scheduled again; a scheduled (or done) one may not be replaced (cancel it first).
    if (prev && prev.status !== 'cancelled') throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'Deletion is already scheduled for this group.');
    const executeAfter = now + DELETION_GRACE_MS;
    return {
      statements: [
        env.DB.prepare(
          `INSERT INTO group_deletions (group_id, status, scheduled_by, scheduled_at, execute_after, reason_code) VALUES (?1, 'scheduled', ?2, ?3, ?4, ?5)
           ON CONFLICT(group_id) DO UPDATE SET status = CASE WHEN status = 'cancelled' THEN 'scheduled' ELSE NULL END,
             scheduled_by = ?2, scheduled_at = ?3, execute_after = ?4, reason_code = ?5, cancelled_at = NULL`,
        ).bind(groupId, session.adminId, now, executeAfter, a.reasonCode), // NULL status aborts the batch if someone scheduled it meanwhile
      ],
      audit: { targetType: 'group', targetId: groupId, after: { executeAfter, counts } },
      result: { groupId, executeAfter, counts },
    };
  });
}

export async function cancelGroupDeletion(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CANCEL');
  const groupId = groupParam(body.groupId);
  return runAdminAction(env, session, a, 'group.delete.cancel', now, requestId, async () => {
    const row = await env.DB.prepare('SELECT status FROM group_deletions WHERE group_id = ?').bind(groupId).first<{ status: string }>();
    if (row?.status !== 'scheduled') throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'No scheduled deletion for this group.');
    const out = { groupId, cancelled: true };
    return {
      // Aborts (NULL status) if the cron executed it or another admin cancelled it since the read.
      statements: [env.DB.prepare("UPDATE group_deletions SET status = CASE WHEN status = 'scheduled' THEN 'cancelled' ELSE NULL END, cancelled_at = ?2 WHERE group_id = ?1").bind(groupId, now)],
      audit: { targetType: 'group', targetId: groupId, after: out },
      result: out,
    };
  });
}

/** Rows left behind by groups that no longer exist, per table. Counts only. */
export async function previewOrphans(env: AdminEnv) {
  const counts = await orphanGroupCounts(env.DB);
  return { counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

/**
 * Deletes every orphaned group row in one batch. Needs a recent sign-in and the word CLEAN. The audit records the counts
 * read just before the batch. Receipt photo bytes are not touched here (the admin Worker has no R2 binding): with their
 * rows gone, the consumer's daily receipt sweep removes them as strays.
 */
export async function cleanOrphans(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CLEAN');
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, 'maintenance.orphans.clean', now, requestId, async () => {
    const { counts, total } = await previewOrphans(env);
    const out = { removed: counts, total };
    return { statements: total ? deleteOrphanStmts(env.DB) : [], audit: { targetType: 'maintenance', targetId: 'orphans', after: out }, result: out };
  });
}

/**
 * Runs the daily retention purge now, for when the cron run failed or is overdue. Recorded as an `admin.purge` job run so the
 * job alert clears, and audited with who asked. The purge is idempotent, so no replay record is kept.
 */
export async function runPurgeNow(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'PURGE');
  const removed = await recordJob(env, 'admin.purge', () => purgeExpired(env, now), () => now);
  await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'maintenance.purge.manual', after: removed, reasonCode: a.reasonCode, reasonText: a.reasonText, requestId }, now);
  return { removed };
}

const liveSessionCounts = async (db: D1Database, uid: string) => {
  const [w, n] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS n FROM web_sessions WHERE uid = ? AND revoked_at IS NULL').bind(uid).first<{ n: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM native_sessions WHERE uid = ? AND revoked_at IS NULL').bind(uid).first<{ n: number }>(),
  ]);
  return { web: w?.n ?? 0, native: n?.n ?? 0 };
};
const revokeAllStmts = (db: D1Database, uid: string, now: number) => [
  db.prepare('UPDATE web_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid),
  db.prepare('UPDATE native_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid),
];

/** Locks the account (every request is refused from now on) and revokes its sessions. Needs a recent sign-in. */
export async function lockAccount(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'LOCK');
  const uid = uidParam(body.uid);
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, 'account.lock', now, requestId, async () => {
    const db = env.DB;
    // Counted just before the batch revokes them: the audit records what was live at that moment.
    const revoked = await liveSessionCounts(db, uid);
    return {
      statements: [
        db.prepare('INSERT OR IGNORE INTO account_locks (uid, locked_at, locked_by, reason_code) VALUES (?1, ?2, ?3, ?4)').bind(uid, now, session.adminId, a.reasonCode),
        ...revokeAllStmts(db, uid, now),
      ],
      audit: { targetType: 'account', targetId: await accountRef(uid), after: revoked },
      result: { uid, locked: true, revoked },
    };
  });
}

export async function unlockAccount(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'UNLOCK');
  const uid = uidParam(body.uid);
  return runAdminAction(env, session, a, 'account.unlock', now, requestId, async () => {
    const wasLocked = !!(await env.DB.prepare('SELECT 1 AS x FROM account_locks WHERE uid = ?').bind(uid).first());
    return {
      statements: [env.DB.prepare('DELETE FROM account_locks WHERE uid = ?').bind(uid)],
      audit: { targetType: 'account', targetId: await accountRef(uid), after: { wasLocked } },
      result: { uid, locked: false, wasLocked },
    };
  });
}
