// Replacement for realtime listeners (docs/CLOUDFLARE_PLAN.md 2.7): a per-group change feed the app polls,
// and the caller's own access rows. Every mutation writes `changes` rows with a strictly increasing per-group seq;
// the feed returns the CURRENT row for each touched entity (latest change wins), so clients apply by revision.
import { READ, requireAccess } from './access';
import { groupDoc, participantDoc, type AccessRow, type GroupRow, type ParticipantRow } from './docs';
import { commandError } from './errors';

const MAX_LIMIT = 200;
export interface FeedItem { seq: number; entityType: string; doc?: unknown; removed?: boolean; id?: string }
export interface Feed { items: FeedItem[]; nextSeq: number; hasMore: boolean }

// Entity tables the feed reads. `ids` travel as one JSON-array bind (D1 caps bound parameters per query).
const TABLES: Record<string, { sql: string; key: (r: any) => string; doc: (r: any) => unknown }> = {
  group: { sql: 'SELECT * FROM groups WHERE group_id = ? AND group_id IN (SELECT value FROM json_each(?))',
    key: (r: GroupRow) => r.group_id, doc: groupDoc },
  participant: { sql: 'SELECT * FROM participants WHERE group_id = ? AND participant_id IN (SELECT value FROM json_each(?))',
    key: (r: ParticipantRow) => r.participant_id, doc: participantDoc },
  expense: { sql: 'SELECT expense_id, doc_json FROM expenses WHERE group_id = ? AND expense_id IN (SELECT value FROM json_each(?))',
    key: (r) => r.expense_id, doc: (r) => JSON.parse(r.doc_json) },
  category: { sql: 'SELECT category_id, doc_json FROM categories WHERE group_id = ? AND category_id IN (SELECT value FROM json_each(?))',
    key: (r) => r.category_id, doc: (r) => JSON.parse(r.doc_json) },
  categoryOverride: { sql: 'SELECT override_id, doc_json FROM category_overrides WHERE group_id = ? AND override_id IN (SELECT value FROM json_each(?))',
    key: (r) => r.override_id, doc: (r) => JSON.parse(r.doc_json) },
  recurring: { sql: 'SELECT recurring_id, doc_json FROM recurring WHERE group_id = ? AND recurring_id IN (SELECT value FROM json_each(?))',
    key: (r) => r.recurring_id, doc: (r) => JSON.parse(r.doc_json) },
  receipt: { sql: 'SELECT receipt_id, doc_json FROM receipts WHERE group_id = ? AND receipt_id IN (SELECT value FROM json_each(?))',
    key: (r) => r.receipt_id, doc: (r) => JSON.parse(r.doc_json) },
  request: { sql: `SELECT r.request_id, r.kind, r.subject_id, r.status, r.resolved_at, r.requested_by,
      o.result_revision,
      COALESCE(json_extract(r.payload_json, '$.operationId'),
        (SELECT operation_id FROM operations WHERE group_id = r.group_id AND uid = r.requested_by
          AND type IN ('requestExpenseChange', 'requestParticipantChange') AND json_extract(result_json, '$.doc') = r.request_id LIMIT 1)) AS source_operation_id
      FROM change_requests r LEFT JOIN operations o ON o.group_id = r.group_id AND o.operation_id = 'cr-' || r.request_id
      WHERE r.group_id = ? AND r.status != 'pending' AND r.request_id IN (SELECT value FROM json_each(?))`,
    key: (r) => r.request_id, doc: (r) => ({ requestId: r.request_id, kind: r.kind, expenseId: r.subject_id,
      status: r.status, resolvedAt: r.resolved_at, requestedBy: r.requested_by,
      operationId: r.source_operation_id, revision: r.result_revision ?? null }) },
};

export async function getChanges(db: D1Database, uid: string, groupId: string, sinceRaw: string | null, limitRaw: string | null): Promise<Feed> {
  const since = Number(sinceRaw ?? 0), limit = Number(limitRaw ?? MAX_LIMIT);
  if (!Number.isSafeInteger(since) || since < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Bad since/limit.');
  }
  await requireAccess(db, uid, groupId, READ);
  const take = Math.min(limit, MAX_LIMIT);
  const { results: page } = await db.prepare('SELECT seq, entity_type, entity_id FROM changes WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?')
    .bind(groupId, since, take + 1).all<{ seq: number; entity_type: string; entity_id: string }>();
  const hasMore = page.length > take;
  const rows = hasMore ? page.slice(0, take) : page;

  // Latest change per entity in this page; a later page repeats an entity only if it changed again.
  const latest = new Map<string, { seq: number; type: string; id: string }>();
  for (const r of rows) latest.set(`${r.entity_type}:${r.entity_id}`, { seq: r.seq, type: r.entity_type, id: r.entity_id });
  const byType = new Map<string, string[]>();
  for (const c of latest.values()) byType.set(c.type, [...(byType.get(c.type) ?? []), c.id]);
  const docs = new Map<string, unknown>();
  for (const [type, ids] of byType) {
    const t = TABLES[type];
    if (!t) continue;
    const { results } = await db.prepare(t.sql).bind(groupId, JSON.stringify(ids)).all<any>();
    for (const r of results) docs.set(`${type}:${t.key(r)}`, t.doc(r));
  }
  const items: FeedItem[] = [];
  if (since === 0) {
    // The group doc has no change rows of its own; every snapshot starts with it.
    const g = await db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(groupId).first<GroupRow>();
    if (g) items.push({ seq: 0, entityType: 'group', doc: groupDoc(g) });
  }
  for (const [k, c] of latest) {
    if (docs.has(k)) items.push({ seq: c.seq, entityType: c.type, doc: docs.get(k) });
    // Only receipts are ever purged; the client drops the row.
    else if (c.type === 'receipt') items.push({ seq: c.seq, entityType: 'receipt', removed: true, id: c.id } as FeedItem);
  }
  return { items, nextSeq: rows.length ? rows[rows.length - 1].seq : since, hasMore };
}

// Own access rows, including revoked ones, so a removed member still sees why (AT-025).
export async function myGroups(db: D1Database, uid: string) {
  // `members` (people with live access) lets the app notice that someone joined.
  const { results } = await db.prepare(`SELECT a.group_id, a.role, a.revoked_at,
      (SELECT COUNT(*) FROM access m WHERE m.group_id = a.group_id AND m.revoked_at IS NULL) AS members
    FROM access a WHERE a.uid = ? ORDER BY a.joined_at`)
    .bind(uid).all<Pick<AccessRow, 'group_id' | 'role' | 'revoked_at'> & { members: number }>();
  return results.map((r) => ({ groupId: r.group_id, role: r.role, revoked: r.revoked_at != null, members: r.members }));
}
