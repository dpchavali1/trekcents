import { commandError } from '../errors';
import { orphanGroupCounts } from '../groupData';
import type { AdminEnv } from './env';

const GROUP_ID = /^[A-Za-z0-9_-]{4,64}$/;
const SCAN_LIMIT = 5000;
const MAX_ISSUES = 100;

export interface Issue { code: string; entityType: string; entityId: string; repairable: false }

/** Participant ids an expense document refers to. Read here, never returned: the check reports entity ids only. */
function referencedIds(doc: unknown): string[] {
  if (!doc || typeof doc !== 'object') return [];
  const d = doc as Record<string, unknown>;
  const out: string[] = [];
  if (Array.isArray(d.splitParticipantIds)) for (const x of d.splitParticipantIds) if (typeof x === 'string') out.push(x);
  for (const key of ['splitShares', 'payerContributions']) {
    const v = d[key];
    if (Array.isArray(v)) for (const x of v) if (x && typeof x === 'object' && typeof (x as { participantId?: unknown }).participantId === 'string') out.push((x as { participantId: string }).participantId);
  }
  return out;
}

/**
 * Read-only structural check of one group (spec 17). Reports codes and entity ids, never content, and never repairs.
 * Not covered yet: zero-sum balances and supported split shapes (they need the shared domain allocator, which the admin
 * Worker does not import) and recurring-occurrence references.
 */
export async function checkGroup(env: AdminEnv, groupId: string) {
  if (!GROUP_ID.test(groupId)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid group id.');
  const db = env.DB;
  const g = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
  if (!g) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');

  const issues: Issue[] = [];
  const add = (code: string, entityType: string, entityId: string) => { if (issues.length < MAX_ISSUES) issues.push({ code, entityType, entityId, repairable: false }); };

  const [participants, expenses, owners, orphans, claims, receipts, feed] = await Promise.all([
    db.prepare('SELECT participant_id FROM participants WHERE group_id = ?').bind(groupId).all<{ participant_id: string }>(),
    db.prepare('SELECT expense_id, payer_participant_id, receipt_id, doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL LIMIT ?').bind(groupId, SCAN_LIMIT)
      .all<{ expense_id: string; payer_participant_id: string; receipt_id: string | null; doc_json: string }>(),
    db.prepare("SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND revoked_at IS NULL AND role = 'owner'").bind(groupId).first<{ n: number }>(),
    db.prepare(`SELECT a.uid FROM access a WHERE a.group_id = ?1 AND a.revoked_at IS NULL AND a.linked_participant_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM participants p WHERE p.group_id = ?1 AND p.participant_id = a.linked_participant_id) LIMIT 50`).bind(groupId).all<{ uid: string }>(),
    db.prepare('SELECT claimed_by_uid AS uid, COUNT(*) AS n FROM participants WHERE group_id = ? AND is_active = 1 AND claimed_by_uid IS NOT NULL GROUP BY claimed_by_uid HAVING n > 1').bind(groupId).all<{ uid: string }>(),
    db.prepare('SELECT receipt_id, expense_id FROM receipts WHERE group_id = ? AND expense_id IS NOT NULL LIMIT ?').bind(groupId, SCAN_LIMIT).all<{ receipt_id: string; expense_id: string }>(),
    db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(seq), 0) AS top FROM changes WHERE group_id = ?').bind(groupId).first<{ n: number; top: number }>(),
  ]);

  const people = new Set(participants.results.map((p) => p.participant_id));
  const expenseIds = new Set<string>();
  for (const e of expenses.results) {
    expenseIds.add(e.expense_id);
    if (!people.has(e.payer_participant_id)) add('INTEGRITY-001', 'expense', e.expense_id);
    let doc: unknown;
    try { doc = JSON.parse(e.doc_json); } catch { add('INTEGRITY-004', 'expense', e.expense_id); continue; }
    if (referencedIds(doc).some((id) => !people.has(id))) add('INTEGRITY-002', 'expense', e.expense_id);
  }
  if (!owners || owners.n === 0) add('INTEGRITY-010', 'group', groupId);
  for (const o of orphans.results) add('INTEGRITY-011', 'access', o.uid);
  for (const c of claims.results) add('INTEGRITY-012', 'account', c.uid);
  // Receipt rows pointing at an expense that is not among the live ones (only meaningful when the scan was not cut off).
  const truncated = expenses.results.length >= SCAN_LIMIT;
  if (!truncated) {
    const live = new Set(expenseIds);
    const deleted = await db.prepare('SELECT expense_id FROM expenses WHERE group_id = ? AND deleted_at IS NOT NULL').bind(groupId).all<{ expense_id: string }>();
    for (const d of deleted.results) live.add(d.expense_id);
    for (const r of receipts.results) if (!live.has(r.expense_id)) add('INTEGRITY-020', 'receipt', r.receipt_id);
  }
  // Feed sequences are allocated from next_seq, so no change row may sit at or beyond it.
  if (feed && feed.top >= g.next_seq) add('INTEGRITY-030', 'group', groupId);

  return { groupId, result: issues.length === 0 ? 'PASS' : 'ISSUES', issues, scanned: { expenses: expenses.results.length, truncated } };
}

const FLEET_LIMIT = 200;

/** Fleet-wide roll-up of checkGroup: counts per code and the groups affected (ids only), plus access rows left behind by groups that no longer exist. */
export async function integritySummary(env: AdminEnv) {
  const db = env.DB;
  const { results: groups } = await db.prepare('SELECT group_id FROM groups ORDER BY created_at DESC LIMIT ?').bind(FLEET_LIMIT).all<{ group_id: string }>();
  const byCode: Record<string, number> = {};
  const affected: { groupId: string; codes: string[] }[] = [];
  for (const g of groups) {
    const r = await checkGroup(env, g.group_id);
    if (r.result === 'PASS') continue;
    const codes = [...new Set(r.issues.map((i) => i.code))];
    for (const i of r.issues) byCode[i.code] = (byCode[i.code] ?? 0) + 1;
    affected.push({ groupId: g.group_id, codes });
  }
  const orphans = await orphanGroupCounts(db);
  const orphanRows = Object.values(orphans).reduce((a, b) => a + b, 0);
  return { groupsChecked: groups.length, groupsWithIssues: affected.length, byCode, affected: affected.slice(0, 50), orphanAccessRows: orphans.access ?? 0, orphanRows, truncated: groups.length >= FLEET_LIMIT };
}
