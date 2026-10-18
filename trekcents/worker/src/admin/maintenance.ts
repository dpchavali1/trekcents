import { commandError } from '../errors';
import { sha256Hex } from '../crypto';
import { groupDataCounts } from '../groupData';
import { parseAction, requireRecentAuth, withIdempotency } from './actions';
import { writeAudit } from './audit';
import type { AdminSession } from './auth';
import type { AdminEnv } from './env';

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

const audit = (env: AdminEnv, session: AdminSession, a: { reasonCode: string; reasonText?: string }, now: number, requestId: string, action: string, targetType: string, targetId: string, after: unknown) =>
  writeAudit(env.DB, { adminId: session.adminId, role: session.role, action, targetType, targetId, reasonCode: a.reasonCode, reasonText: a.reasonText, after, requestId }, now);

/** The typed confirmation is the group id itself, and the admin must have signed in recently. The group is deleted 7 days later by the consumer cron. */
export async function scheduleGroupDeletion(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const groupId = groupParam(body.groupId);
  const a = parseAction(body, groupId);
  requireRecentAuth(session, now);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'group.delete.schedule', now, async () => {
    const counts = await groupDataCounts(env.DB, groupId);
    if (!counts.groups) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
    const executeAfter = now + DELETION_GRACE_MS;
    // A cancelled row may be scheduled again; a scheduled one may not be replaced (cancel it first).
    const r = await env.DB.prepare(
      `INSERT INTO group_deletions (group_id, status, scheduled_by, scheduled_at, execute_after, reason_code) VALUES (?1, 'scheduled', ?2, ?3, ?4, ?5)
       ON CONFLICT(group_id) DO UPDATE SET status = 'scheduled', scheduled_by = ?2, scheduled_at = ?3, execute_after = ?4, reason_code = ?5, cancelled_at = NULL WHERE status = 'cancelled'`,
    ).bind(groupId, session.adminId, now, executeAfter, a.reasonCode).run();
    if (!(r.meta.changes ?? 0)) throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'Deletion is already scheduled for this group.');
    const out = { groupId, executeAfter, counts };
    await audit(env, session, a, now, requestId, 'group.delete.schedule', 'group', groupId, { executeAfter, counts });
    return out;
  });
  return result;
}

export async function cancelGroupDeletion(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CANCEL');
  const groupId = groupParam(body.groupId);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'group.delete.cancel', now, async () => {
    const r = await env.DB.prepare("UPDATE group_deletions SET status = 'cancelled', cancelled_at = ?2 WHERE group_id = ?1 AND status = 'scheduled'").bind(groupId, now).run();
    if (!(r.meta.changes ?? 0)) throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'No scheduled deletion for this group.');
    const out = { groupId, cancelled: true };
    await audit(env, session, a, now, requestId, 'group.delete.cancel', 'group', groupId, out);
    return out;
  });
  return result;
}

/** Locks the account (every request is refused from now on) and revokes its sessions. Needs a recent sign-in. */
export async function lockAccount(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'LOCK');
  const uid = uidParam(body.uid);
  requireRecentAuth(session, now);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'account.lock', now, async () => {
    const db = env.DB;
    await db.prepare('INSERT OR IGNORE INTO account_locks (uid, locked_at, locked_by, reason_code) VALUES (?1, ?2, ?3, ?4)').bind(uid, now, session.adminId, a.reasonCode).run();
    const w = await db.prepare('UPDATE web_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid).run();
    const n = await db.prepare('UPDATE native_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid).run();
    const out = { uid, locked: true, revoked: { web: w.meta.changes ?? 0, native: n.meta.changes ?? 0 } };
    await audit(env, session, a, now, requestId, 'account.lock', 'account', (await sha256Hex(uid)).slice(0, 16), out.revoked);
    return out;
  });
  return result;
}

export async function unlockAccount(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'UNLOCK');
  const uid = uidParam(body.uid);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'account.unlock', now, async () => {
    const r = await env.DB.prepare('DELETE FROM account_locks WHERE uid = ?').bind(uid).run();
    const out = { uid, locked: false, wasLocked: (r.meta.changes ?? 0) > 0 };
    await audit(env, session, a, now, requestId, 'account.unlock', 'account', (await sha256Hex(uid)).slice(0, 16), { wasLocked: out.wasLocked });
    return out;
  });
  return result;
}
