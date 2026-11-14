// Category commands (spec 4.3), ported from functions/src/categories.ts.
// Every write takes the group's next change seq (see command.ts), which serializes it against expense writes and
// other category writes. Read `next_seq` BEFORE the rows it protects: a writer that lands in between bumps the
// counter, so our batch collides on `changes (group_id, seq)` instead of committing against stale state.
import { builtInCategories, MAX_CUSTOM_CATEGORIES, normalize, SETTLEMENT_CATEGORY, type Category } from '../../src/domain/categories';
import { categoryLabelTaken, parseCategoryOverride, parseCreateCategory, parseUpdateCategory } from '../../src/domain/categoryCommands';
import type { CategoryDoc, CategoryOverrideDoc } from '../../src/domain/schema';
import { WRITE, accessGuard, requireAccess } from './access';
import {
  auditStmt, beginOperation, changeStmts, guardedBump, parse, recordOperation, withRetry, type Versioned,
} from './command';
import { sha256Hex } from './crypto';
import type { Env } from './env';
import { commandError } from './errors';

const conflict = (doc: CategoryDoc | CategoryOverrideDoc) =>
  commandError('aborted', 'CONFLICT', 'Category settings changed.', { server: { revision: doc.revision, doc } });
const asCategory = (doc: CategoryDoc): Category => ({ ...doc, archived: doc.archivedAt != null });

async function groupSeq(db: D1Database, groupId: string): Promise<number> {
  const g = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>();
  if (!g) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  return g.next_seq;
}
async function loadCategories(db: D1Database, groupId: string): Promise<CategoryDoc[]> {
  const { results } = await db.prepare('SELECT doc_json FROM categories WHERE group_id = ?').bind(groupId).all<{ doc_json: string }>();
  return results.map((r) => JSON.parse(r.doc_json) as CategoryDoc);
}

export async function createCategory(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<CategoryDoc>> {
  const db = env.DB;
  const req = parse(parseCreateCategory, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'createCategory', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<CategoryDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const seq = await groupSeq(db, req.groupId);
    const docs = await loadCategories(db, req.groupId);
    const existing = docs.find((d) => d.categoryId === req.categoryId);
    if (existing) throw conflict(existing);
    const all = docs.map(asCategory);
    if (categoryLabelTaken(req.label, [...builtInCategories(), ...all])) throw commandError('already-exists', 'CATEGORY_DUPLICATE', 'Category name already exists.');
    if (all.filter((c) => !c.isBuiltIn && !c.archived).length >= MAX_CUSTOM_CATEGORIES) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Custom category limit reached.', { reason: 'CATEGORY_LIMIT' });

    const doc: CategoryDoc = { categoryId: req.categoryId, label: req.label, isBuiltIn: false, revision: 1, updatedAt: now, updatedByUid: uid, createdByUid: uid };
    const result: Versioned<CategoryDoc> = { revision: 1, doc };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      db.prepare('INSERT INTO categories (group_id, category_id, label, label_norm, archived_at, doc_json, revision, updated_at, updated_by) VALUES (?, ?, ?, ?, NULL, ?, 1, ?, ?)')
        .bind(req.groupId, doc.categoryId, doc.label, normalize(doc.label), JSON.stringify(doc), now, uid),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'category', entityId: doc.categoryId, revision: 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'CATEGORY_CREATED', actorUid: uid, at: now, subjectId: doc.categoryId, after: { label: doc.label } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

export async function updateCategory(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<CategoryDoc>> {
  const db = env.DB;
  const req = parse(parseUpdateCategory, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'updateCategory', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<CategoryDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const seq = await groupSeq(db, req.groupId);
    const docs = await loadCategories(db, req.groupId);
    const cur = docs.find((d) => d.categoryId === req.categoryId);
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown category.');
    if (cur.isBuiltIn) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Built-in category.');
    if (cur.revision !== req.expectedRevision) throw conflict(cur);
    if (cur.archivedAt != null) throw commandError('failed-precondition', 'CATEGORY_ARCHIVED', 'Category archived.', { server: { revision: cur.revision, doc: cur } });
    if (req.label && categoryLabelTaken(req.label, [...builtInCategories(), ...docs.map(asCategory)], req.categoryId)) {
      throw commandError('already-exists', 'CATEGORY_DUPLICATE', 'Category name already exists.');
    }

    const revision = cur.revision + 1;
    const next: CategoryDoc = { ...cur, ...(req.label ? { label: req.label } : { archivedAt: now }), revision, updatedAt: now, updatedByUid: uid };
    const result: Versioned<CategoryDoc> = { revision, doc: next };
    const catWhere = 'group_id = ? AND category_id = ?';
    const stmts: D1PreparedStatement[] = [
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'categories', 'revision', catWhere, cur.revision, revision, [req.groupId, cur.categoryId],
        'label = ?, label_norm = ?, archived_at = ?, doc_json = ?, updated_at = ?, updated_by = ?',
        [next.label, normalize(next.label), next.archivedAt ?? null, JSON.stringify(next), now, uid]),
    ];

    // Archive moves its expenses to Other in the same batch, set-based so the statement count does not grow with
    // the trip. Partial json_set keeps receipt/payment/split fields intact, and the revision bump makes a pending
    // stale expense edit CONFLICT instead of resurrecting the category. The category change takes `seq`; the
    // expenses take seq+1.. in expense_id order.
    let moved = 0;
    if (req.archive) {
      // A repayment is never reclassified as spending here (that has its own approval path), even if a legacy
      // custom category somehow shares the settlement id.
      const touched = `group_id = ? AND category_id = ? AND category_id != '${SETTLEMENT_CATEGORY}'`;
      moved = (await db.prepare(`SELECT COUNT(*) AS n FROM expenses WHERE ${touched}`)
        .bind(req.groupId, req.categoryId).first<{ n: number }>())!.n;
      stmts.push(db.prepare(`UPDATE expenses SET category_id = 'other', revision = revision + 1, updated_at = ?, updated_by = ?, client_operation_id = ?,
          doc_json = json_set(doc_json, '$.categoryId', 'other', '$.categorySource', 'USER', '$.revision', revision + 1,
            '$.updatedAt', ?, '$.updatedByUid', ?, '$.clientOperationId', ?) WHERE ${touched}`)
        .bind(now, uid, req.operationId, now, uid, req.operationId, req.groupId, req.categoryId));
    }
    stmts.push(...changeStmts(db, req.groupId, seq, [{ entityType: 'category', entityId: cur.categoryId, revision }]));
    if (req.archive) {
      // The UPDATE above already moved the rows, so select them by the operation id it stamped.
      stmts.push(
        db.prepare(`INSERT INTO changes (group_id, seq, entity_type, entity_id, revision)
          SELECT group_id, ? + row_number() OVER (ORDER BY expense_id), 'expense', expense_id, revision FROM expenses WHERE group_id = ? AND client_operation_id = ?`)
          .bind(seq, req.groupId, req.operationId),
        db.prepare('UPDATE groups SET next_seq = next_seq + ? WHERE group_id = ?').bind(moved, req.groupId),
        db.prepare(`INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
          SELECT group_id, NULL, 'EXPENSE_UPDATED', ?, ?, expense_id, json_object('categoryId', ?, 'revision', revision - 1),
            json_object('categoryId', 'other', 'revision', revision) FROM expenses WHERE group_id = ? AND client_operation_id = ?`)
          .bind(uid, now, req.categoryId, req.groupId, req.operationId),
      );
    }
    stmts.push(
      auditStmt(db, { groupId: req.groupId, type: req.archive ? 'CATEGORY_ARCHIVED' : 'CATEGORY_RENAMED', actorUid: uid, at: now, subjectId: cur.categoryId,
        before: { label: cur.label }, after: { label: next.label, expensesReassigned: moved } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
    );
    await db.batch(stmts);
    return result;
  });
}

export async function setCategoryOverride(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<CategoryOverrideDoc>> {
  const db = env.DB;
  const req = parse(parseCategoryOverride, data);
  if (req.overrideId !== await sha256Hex(normalize(req.phrase))) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid overrideId.');
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'setCategoryOverride', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<CategoryOverrideDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const seq = await groupSeq(db, req.groupId);
    const row = await db.prepare('SELECT doc_json FROM category_overrides WHERE group_id = ? AND override_id = ?')
      .bind(req.groupId, req.overrideId).first<{ doc_json: string }>();
    const cur = row ? JSON.parse(row.doc_json) as CategoryOverrideDoc : undefined;
    if ((cur?.revision ?? 0) !== req.expectedRevision) {
      if (cur) throw conflict(cur);
      throw commandError('aborted', 'CONFLICT', 'Remembered choice no longer exists.');
    }
    if (!req.clear && req.categoryId !== null && !builtInCategories().some((c) => c.categoryId === req.categoryId)) {
      const cat = (await loadCategories(db, req.groupId)).find((c) => c.categoryId === req.categoryId);
      if (!cat || cat.archivedAt != null) throw commandError('failed-precondition', 'CATEGORY_ARCHIVED', 'Category is unavailable.');
    }

    const revision = (cur?.revision ?? 0) + 1;
    const doc: CategoryOverrideDoc = { overrideId: req.overrideId, phrase: req.phrase, categoryId: req.clear ? null : req.categoryId!, cleared: !!req.clear, revision, updatedAt: now, updatedByUid: uid };
    const result: Versioned<CategoryOverrideDoc> = { revision, doc };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      cur
        ? guardedBump(db, 'category_overrides', 'revision', 'group_id = ? AND override_id = ?', cur.revision, revision, [req.groupId, req.overrideId],
          'doc_json = ?, updated_at = ?, updated_by = ?', [JSON.stringify(doc), now, uid])
        : db.prepare('INSERT INTO category_overrides (group_id, override_id, doc_json, revision, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?)')
          .bind(req.groupId, req.overrideId, JSON.stringify(doc), now, uid),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'categoryOverride', entityId: req.overrideId, revision }]),
      auditStmt(db, { groupId: req.groupId, type: 'CATEGORY_OVERRIDE_CHANGED', actorUid: uid, at: now, subjectId: req.overrideId,
        before: { categoryId: cur?.categoryId ?? null, cleared: cur?.cleared ?? true }, after: { categoryId: doc.categoryId, cleared: doc.cleared! } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}
