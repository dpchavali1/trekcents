// Category mutations share the access, revision, idempotency and audit contract.
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { builtInCategories, MAX_CUSTOM_CATEGORIES, normalize, type Category } from '../../src/domain/categories';
import { categoryLabelTaken, parseCategoryOverride, parseCreateCategory, parseUpdateCategory } from '../../src/domain/categoryCommands';
import type { CategoryDoc, CategoryOverrideDoc, ExpenseDoc } from '../../src/domain/schema';
import { WRITE, commandError, requireAccess } from './access';
import { audit, beginOperation, groupDoc, parse, sha256, wire, type CommandContext } from './command';
import type { Versioned } from './groups';

const conflict = (doc: CategoryDoc | CategoryOverrideDoc) => commandError('aborted', 'CONFLICT', 'Category settings changed.', { server: { revision: doc.revision, doc: wire(doc) } });
const asCategory = (doc: CategoryDoc): Category => ({ ...doc, archived: doc.archivedAt != null });

export async function createCategory(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseCreateCategory, data);
  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<CategoryDoc>>(db, tx, { ...req, uid, type: 'createCategory', request: req });
    if ('replay' in op) return op.replay;
    const categories = await tx.get(groupDoc(db, req.groupId).collection('categories'));
    const all = categories.docs.map((d) => asCategory(d.data() as CategoryDoc));
    const existing = categories.docs.find((d) => d.id === req.categoryId);
    if (existing) throw conflict(existing.data() as CategoryDoc);
    if (categoryLabelTaken(req.label, [...builtInCategories(), ...all])) throw commandError('already-exists', 'CATEGORY_DUPLICATE', 'Category name already exists.');
    if (all.filter((c) => !c.isBuiltIn && !c.archived).length >= MAX_CUSTOM_CATEGORIES) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Custom category limit reached.');
    const at = Timestamp.fromDate(ctx.now);
    const doc: CategoryDoc = { categoryId: req.categoryId, label: req.label, isBuiltIn: false, revision: 1, updatedAt: at, updatedByUid: uid, createdByUid: uid };
    tx.create(groupDoc(db, req.groupId, 'categories', doc.categoryId), doc);
    audit(db, tx, req.groupId, { type: 'CATEGORY_CREATED', actorUid: uid, at, subjectId: doc.categoryId, after: { label: doc.label } });
    return op.commit({ revision: 1, doc: wire(doc) }, 1);
  });
}

export async function updateCategory(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseUpdateCategory, data);
  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<CategoryDoc>>(db, tx, { ...req, uid, type: 'updateCategory', request: req });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'categories', req.categoryId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown category.');
    const cur = snap.data() as CategoryDoc;
    if (cur.isBuiltIn) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Built-in category.');
    if (cur.revision !== req.expectedRevision) throw conflict(cur);
    if (cur.archivedAt != null) throw commandError('failed-precondition', 'CATEGORY_ARCHIVED', 'Category archived.', { server: { revision: cur.revision, doc: wire(cur) } });
    // Read everything before writes. Reading this category also serializes
    // concurrent expense creation, which checks its archive state.
    const categories = req.label ? await tx.get(groupDoc(db, req.groupId).collection('categories')) : null;
    if (req.label && categoryLabelTaken(req.label, [...builtInCategories(), ...categories!.docs.map((d) => asCategory(d.data() as CategoryDoc))], req.categoryId)) throw commandError('already-exists', 'CATEGORY_DUPLICATE', 'Category name already exists.');
    const expenses = req.archive ? await tx.get(groupDoc(db, req.groupId).collection('expenses').where('categoryId', '==', req.categoryId)) : null;
    const at = Timestamp.fromDate(ctx.now);
    const next: CategoryDoc = { ...cur, ...(req.label ? { label: req.label } : { archivedAt: at }), revision: cur.revision + 1, updatedAt: at, updatedByUid: uid };
    // Partial updates keep receipt/payment/split fields intact and make
    // pending stale expense edits conflict rather than resurrect the category.
    for (const e of expenses?.docs ?? []) {
      const doc = e.data() as ExpenseDoc;
      tx.update(e.ref, { categoryId: 'other', categorySource: 'USER', revision: doc.revision + 1, updatedAt: at, updatedByUid: uid, clientOperationId: req.operationId });
      audit(db, tx, req.groupId, { type: 'EXPENSE_UPDATED', actorUid: uid, at, subjectId: e.id, before: { categoryId: req.categoryId, revision: doc.revision }, after: { categoryId: 'other', revision: doc.revision + 1 } });
    }
    tx.set(ref, next);
    audit(db, tx, req.groupId, { type: req.archive ? 'CATEGORY_ARCHIVED' : 'CATEGORY_RENAMED', actorUid: uid, at, subjectId: req.categoryId, before: { label: cur.label }, after: { label: next.label, expensesReassigned: expenses?.size ?? 0 } });
    return op.commit({ revision: next.revision, doc: wire(next) }, next.revision);
  });
}

export async function setCategoryOverride(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseCategoryOverride, data);
  if (req.overrideId !== sha256(normalize(req.phrase))) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid overrideId.');
  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<CategoryOverrideDoc>>(db, tx, { ...req, uid, type: 'setCategoryOverride', request: req });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'categoryOverrides', req.overrideId);
    const cur = (await tx.get(ref)).data() as CategoryOverrideDoc | undefined;
    if ((cur?.revision ?? 0) !== req.expectedRevision) {
      if (cur) throw conflict(cur);
      throw commandError('aborted', 'CONFLICT', 'Remembered choice no longer exists.');
    }
    if (!req.clear && req.categoryId !== null && !builtInCategories().some((c) => c.categoryId === req.categoryId)) {
      const cat = (await tx.get(groupDoc(db, req.groupId, 'categories', req.categoryId!))).data() as CategoryDoc | undefined;
      if (!cat || cat.archivedAt != null) throw commandError('failed-precondition', 'CATEGORY_ARCHIVED', 'Category is unavailable.');
    }
    const at = Timestamp.fromDate(ctx.now);
    const doc: CategoryOverrideDoc = { overrideId: req.overrideId, phrase: req.phrase, categoryId: req.clear ? null : req.categoryId!, cleared: !!req.clear, revision: (cur?.revision ?? 0) + 1, updatedAt: at, updatedByUid: uid };
    tx.set(ref, doc);
    audit(db, tx, req.groupId, { type: 'CATEGORY_OVERRIDE_CHANGED', actorUid: uid, at, subjectId: req.overrideId, before: { categoryId: cur?.categoryId ?? null, cleared: cur?.cleared ?? true }, after: { categoryId: doc.categoryId, cleared: doc.cleared! } });
    return op.commit({ revision: doc.revision, doc: wire(doc) }, doc.revision);
  });
}
