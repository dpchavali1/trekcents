// Recurring-expense template commands (roadmap G, docs/RECURRING_PLAN.md), on the category pattern: every write takes
// the group's next change seq, read BEFORE the rows it protects (see categories.ts). Adding an occurrence is an ordinary
// createExpense with a deterministic id, so it never touches the template. Off unless FEATURES_ON names `recurringExpenses`.
import { isBuiltInCategory } from '../../src/domain/expenseCommands';
import { MAX_RECURRING, parseCreateRecurring, parseUpdateRecurring, recurringPeopleProblem, type RecurringFields } from '../../src/domain/recurringCommands';
import type { RecurringDoc } from '../../src/domain/schema';
import { WRITE, accessGuard, requireAccess } from './access';
import { auditStmt, beginOperation, changeStmts, guardedBump, parse, recordOperation, withRetry, type Versioned } from './command';
import { serverAccepts } from './config';
import type { Env } from './env';
import { commandError } from './errors';

const conflict = (doc: RecurringDoc) =>
  commandError('aborted', 'CONFLICT', 'Recurring expense changed.', { server: { revision: doc.revision, doc } });
const invalid = (field: string) => commandError('invalid-argument', 'INVALID_ARGUMENT', `Invalid ${field}`);

function gate(env: Env) {
  if (!serverAccepts(env, 'recurringExpenses')) throw invalid('recurring');
}

async function groupSeq(db: D1Database, groupId: string): Promise<number> {
  const g = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
  if (!g) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  return g.next_seq;
}

// The people and category a template names must exist in the group; the expense rules run again on each occurrence.
async function checkInGroup(db: D1Database, groupId: string, f: RecurringFields) {
  const { results } = await db.prepare('SELECT participant_id FROM participants WHERE group_id = ?').bind(groupId).all<{ participant_id: string }>();
  const problem = recurringPeopleProblem(f, new Set(results.map((r) => r.participant_id)));
  if (problem) throw invalid(problem);
  if (!isBuiltInCategory(f.categoryId)) {
    const cat = await db.prepare('SELECT archived_at FROM categories WHERE group_id = ? AND category_id = ?')
      .bind(groupId, f.categoryId).first<{ archived_at: number | null }>();
    if (!cat || cat.archived_at != null) throw invalid('categoryId');
  }
}

async function loadRecurring(db: D1Database, groupId: string, recurringId: string): Promise<RecurringDoc | null> {
  const row = await db.prepare('SELECT doc_json FROM recurring WHERE group_id = ? AND recurring_id = ?').bind(groupId, recurringId).first<{ doc_json: string }>();
  return row ? (JSON.parse(row.doc_json) as RecurringDoc) : null;
}

export async function createRecurring(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<RecurringDoc>> {
  const db = env.DB;
  const req = parse(parseCreateRecurring, data);
  gate(env);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'createRecurring', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<RecurringDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const seq = await groupSeq(db, req.groupId);
    const existing = await loadRecurring(db, req.groupId, req.recurring.recurringId);
    if (existing) throw conflict(existing);
    const live = await db.prepare('SELECT COUNT(*) AS n FROM recurring WHERE group_id = ? AND archived_at IS NULL').bind(req.groupId).first<{ n: number }>();
    if ((live?.n ?? 0) >= MAX_RECURRING) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Recurring expense limit reached.', { reason: 'RECURRING_LIMIT' });
    await checkInGroup(db, req.groupId, req.recurring);

    const doc: RecurringDoc = { ...req.recurring, revision: 1, updatedAt: now, updatedByUid: uid, createdByUid: uid };
    const result: Versioned<RecurringDoc> = { revision: 1, doc };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      db.prepare('INSERT INTO recurring (group_id, recurring_id, archived_at, doc_json, revision, updated_at, updated_by) VALUES (?, ?, NULL, ?, 1, ?, ?)')
        .bind(req.groupId, doc.recurringId, JSON.stringify(doc), now, uid),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'recurring', entityId: doc.recurringId, revision: 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'RECURRING_CREATED', actorUid: uid, at: now, subjectId: doc.recurringId, after: { description: doc.description } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

export async function updateRecurring(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<RecurringDoc>> {
  const db = env.DB;
  const req = parse(parseUpdateRecurring, data);
  gate(env);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'updateRecurring', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<RecurringDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const seq = await groupSeq(db, req.groupId);
    const cur = await loadRecurring(db, req.groupId, req.recurringId);
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown recurring expense.');
    if (cur.revision !== req.expectedRevision || cur.archivedAt != null) throw conflict(cur);
    if ('recurring' in req) await checkInGroup(db, req.groupId, req.recurring);

    const revision = cur.revision + 1;
    const next: RecurringDoc = 'recurring' in req
      ? { ...req.recurring, revision, updatedAt: now, updatedByUid: uid, createdByUid: cur.createdByUid }
      : { ...cur, archivedAt: now, revision, updatedAt: now, updatedByUid: uid };
    const result: Versioned<RecurringDoc> = { revision, doc: next };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'recurring', 'revision', 'group_id = ? AND recurring_id = ?', cur.revision, revision, [req.groupId, cur.recurringId],
        'archived_at = ?, doc_json = ?, updated_at = ?, updated_by = ?', [next.archivedAt ?? null, JSON.stringify(next), now, uid]),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'recurring', entityId: cur.recurringId, revision }]),
      auditStmt(db, { groupId: req.groupId, type: 'archive' in req ? 'RECURRING_ARCHIVED' : 'RECURRING_CHANGED', actorUid: uid, at: now, subjectId: cur.recurringId, after: { description: next.description } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}
