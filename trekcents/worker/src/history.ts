// Expense history (src/domain/history.ts): the audit log's expense entries, newest first. Any member who can
// read the group can read its history; nothing here writes, and only commands ever append to `audit`.
import { GROUP_HISTORY_TYPES, GROUP_HISTORY_TYPES_V1, HISTORY_LIMITS, HISTORY_TYPES, parseGetHistory, type HistoryEntry, type HistoryPage } from '../../src/domain/history';
import { READ, requireAccess } from './access';
import { parse } from './command';
import type { Env } from './env';

interface AuditRow { id: number; type: HistoryEntry['type']; actor_uid: string; at: number; subject_id: string; before_json: string | null; after_json: string | null }

export async function getHistory(env: Env, uid: string, data: unknown): Promise<HistoryPage> {
  const db = env.DB;
  const req = parse(parseGetHistory, data);
  await requireAccess(db, uid, req.groupId, READ);
  const take = req.limit ?? HISTORY_LIMITS.page;
  const { results } = await db.prepare(`SELECT id, type, actor_uid, at, subject_id, before_json, after_json FROM audit
      WHERE group_id = ?1 AND type IN (SELECT value FROM json_each(?2)) AND (?3 IS NULL OR subject_id = ?3) AND id < ?4
      ORDER BY id DESC LIMIT ?5`)
    .bind(req.groupId, JSON.stringify(req.groupEvents && !req.expenseId
      ? [...HISTORY_TYPES, ...(req.groupEvents === true ? GROUP_HISTORY_TYPES_V1 : GROUP_HISTORY_TYPES)] : HISTORY_TYPES), req.expenseId ?? null, req.beforeId ?? Number.MAX_SAFE_INTEGER, take + 1)
    .all<AuditRow>();
  const entries = results.slice(0, take).map((r): HistoryEntry => ({
    id: r.id, type: r.type, actorUid: r.actor_uid, at: r.at, expenseId: r.subject_id,
    ...(r.before_json && { before: JSON.parse(r.before_json) }),
    ...(r.after_json && { after: JSON.parse(r.after_json) }),
  }));
  return { entries, hasMore: results.length > take };
}
