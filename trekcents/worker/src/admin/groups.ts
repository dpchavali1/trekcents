import { commandError } from '../errors';
import type { AdminEnv } from './env';

const GROUP_ID = /^[A-Za-z0-9_-]{4,64}$/;
const n = async (db: D1Database, sql: string, ...bind: unknown[]) => (await db.prepare(sql).bind(...bind).first<{ n: number }>())?.n ?? 0;

/** Exact group id. Ids, counts, timestamps and policy flags only: no name, description, participant names, amounts or categories. */
export async function lookupGroup(env: AdminEnv, url: URL, now: number) {
  const id = url.searchParams.get('id')?.trim() ?? '';
  if (!GROUP_ID.test(id)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid group id.');
  const db = env.DB;
  const g = await db.prepare('SELECT group_id, currency_code, created_at, revision, updated_at, next_seq, claim_approval FROM groups WHERE group_id = ?').bind(id)
    .first<{ group_id: string; currency_code: string; created_at: number; revision: number; updated_at: number; next_seq: number; claim_approval: number }>();
  if (!g) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  const [members, owners, participants, expenses, deleted, invites, receipts, lastChange] = await Promise.all([
    n(db, 'SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND revoked_at IS NULL', id),
    n(db, "SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND revoked_at IS NULL AND role = 'owner'", id),
    n(db, 'SELECT COUNT(*) AS n FROM participants WHERE group_id = ? AND is_active = 1', id),
    n(db, 'SELECT COUNT(*) AS n FROM expenses WHERE group_id = ? AND deleted_at IS NULL', id),
    n(db, 'SELECT COUNT(*) AS n FROM expenses WHERE group_id = ? AND deleted_at IS NOT NULL', id),
    n(db, 'SELECT COUNT(*) AS n FROM invites WHERE group_id = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND uses < max_uses', id, now),
    db.prepare('SELECT status, COUNT(*) AS n FROM receipts WHERE group_id = ? GROUP BY status').bind(id).all<{ status: string; n: number }>(),
    db.prepare('SELECT MAX(updated_at) AS at FROM expenses WHERE group_id = ?').bind(id).first<{ at: number | null }>(),
  ]);
  return {
    groupId: g.group_id,
    currency: g.currency_code,
    createdAt: g.created_at,
    revision: g.revision,
    nextSeq: g.next_seq,
    lastActivityAt: Math.max(g.updated_at, lastChange?.at ?? 0),
    claimApproval: !!g.claim_approval,
    counts: { members, owners, participants, expenses, deletedExpenses: deleted, activeInvites: invites },
    receipts: Object.fromEntries(receipts.results.map((r) => [r.status, r.n])),
  };
}
