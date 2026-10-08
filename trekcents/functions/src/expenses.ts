// Expense commands (spec 4.1, 4.2, 6.2, 6.3; AT-020/021/034). Same shape as
// ./groups: one transaction does the access check, the idempotency ledger,
// the reads (group, every participant, the expense), then the writes. The
// participant reads put membership in the transaction, so a concurrent join
// date change and this expense can't both pass the payer-date rule.
import { Timestamp, type Firestore, type Transaction } from 'firebase-admin/firestore';
import {
  checkExpenseInGroup,
  isBuiltInCategory,
  parseCreateExpense,
  parseDeleteExpense,
  parseUpdateExpense,
  type ExpenseFields,
} from '../../src/domain/expenseCommands';
import type { CategoryDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc } from '../../src/domain/schema';
import { WRITE, commandError, requireAccess } from './access';
import { audit, beginOperation, groupDoc, parse, wire, type CommandContext } from './command';
import type { Versioned } from './groups';

const serverVersion = (doc: ExpenseDoc) => ({ server: { revision: doc.revision, doc: wire(doc) } });

async function checkAgainstGroup(db: Firestore, tx: Transaction, groupId: string, e: ExpenseFields) {
  const [group, participants] = await Promise.all([
    tx.get(groupDoc(db, groupId)),
    tx.get(groupDoc(db, groupId).collection('participants')),
  ]);
  const problem = checkExpenseInGroup(
    e,
    group.data() as GroupDoc,
    participants.docs.map((d) => d.data() as ParticipantDoc),
  );
  if (problem?.code === 'PAYER_BEFORE_JOIN') {
    throw commandError('failed-precondition', 'PAYER_BEFORE_JOIN', 'Payer had not joined yet.', { date: problem.date });
  }
  if (problem) throw commandError('invalid-argument', 'INVALID_ARGUMENT', `Invalid ${problem.field}`);
  if (!isBuiltInCategory(e.categoryId)) {
    const cat = (await tx.get(groupDoc(db, groupId, 'categories', e.categoryId))).data() as CategoryDoc | undefined;
    if (!cat || cat.archivedAt != null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid categoryId');
  }
  // The expense syncs before its photo uploads, so a missing receipt doc is
  // normal (./receipts creates it). One that exists must be this expense's.
  if (e.receiptId !== undefined) {
    const receipt = (await tx.get(groupDoc(db, groupId, 'receipts', e.receiptId))).data() as ReceiptDoc | undefined;
    if (receipt && receipt.expenseId !== e.expenseId) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid receiptId');
  }
}

function expenseDoc(
  groupId: string,
  e: ExpenseFields,
  created: { createdByUid: string; createdAt: unknown },
  stamp: { operationId: string; revision: number; at: Timestamp; uid: string },
): ExpenseDoc {
  return {
    ...e,
    groupId,
    schemaVersion: 2,
    rateEnteredAt: Timestamp.fromMillis(e.rateEnteredAt),
    ...created,
    // The last operation that wrote this version; the ledger dedupes retries.
    clientOperationId: stamp.operationId,
    // Explicit null: the "active expenses" index only sees docs with the field.
    deletedAt: null,
    revision: stamp.revision,
    updatedAt: stamp.at,
    updatedByUid: stamp.uid,
  };
}

export async function createExpense(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseCreateExpense, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<ExpenseDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'createExpense',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'expenses', req.expense.expenseId);
    const cur = await tx.get(ref);
    // Ids are minted once per add sheet, so this is another operation's expense.
    if (cur.exists) throw commandError('aborted', 'CONFLICT', 'Expense exists.', serverVersion(cur.data() as ExpenseDoc));
    await checkAgainstGroup(db, tx, req.groupId, req.expense);

    const doc = expenseDoc(req.groupId, req.expense, { createdByUid: uid, createdAt: at }, {
      operationId: req.operationId, revision: 1, at, uid,
    });
    tx.create(ref, doc);
    audit(db, tx, req.groupId, {
      type: 'EXPENSE_CREATED',
      actorUid: uid,
      at,
      subjectId: doc.expenseId,
      after: { revision: 1, convertedGroupAmountMinor: doc.convertedGroupAmountMinor },
    });
    return op.commit({ revision: 1, doc: wire(doc) }, 1);
  });
}

// Stale revisions are a typed CONFLICT carrying the server version: the app
// keeps the user's edit and offers "Review mine / Use latest" (spec 6.3).
export async function updateExpense(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseUpdateExpense, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<ExpenseDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'updateExpense',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'expenses', req.expense.expenseId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    const cur = snap.data() as ExpenseDoc;
    // Deletion wins over an edit; a blind retry never resurrects it.
    if (cur.deletedAt != null) {
      throw commandError('failed-precondition', 'EXPENSE_DELETED', 'Expense was deleted.', serverVersion(cur));
    }
    if (cur.revision !== req.expectedRevision) {
      throw commandError('aborted', 'CONFLICT', 'Expense changed.', serverVersion(cur));
    }
    await checkAgainstGroup(db, tx, req.groupId, req.expense);

    const next = expenseDoc(req.groupId, req.expense, { createdByUid: cur.createdByUid, createdAt: cur.createdAt }, {
      operationId: req.operationId, revision: cur.revision + 1, at, uid,
    });
    tx.set(ref, next);
    audit(db, tx, req.groupId, {
      type: 'EXPENSE_UPDATED',
      actorUid: uid,
      at,
      subjectId: next.expenseId,
      before: { revision: cur.revision, convertedGroupAmountMinor: cur.convertedGroupAmountMinor },
      after: { revision: next.revision, convertedGroupAmountMinor: next.convertedGroupAmountMinor },
    });
    return op.commit({ revision: next.revision, doc: wire(next) }, next.revision);
  });
}

// Tombstone, not removal (spec 4.1). Deletion takes precedence over edits it
// hasn't seen (spec 6.3), so a stale expectedRevision does not block it; the
// audit entry records which revision it was based on.
export async function deleteExpense(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseDeleteExpense, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<ExpenseDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'deleteExpense',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'expenses', req.expenseId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    const cur = snap.data() as ExpenseDoc;
    // Two phones deleting the same expense both succeed.
    if (cur.deletedAt != null) return op.commit({ revision: cur.revision, doc: wire(cur) }, cur.revision);

    const next: ExpenseDoc = {
      ...cur,
      deletedAt: at,
      clientOperationId: req.operationId,
      revision: cur.revision + 1,
      updatedAt: at,
      updatedByUid: uid,
    };
    tx.set(ref, next);
    audit(db, tx, req.groupId, {
      type: 'EXPENSE_DELETED',
      actorUid: uid,
      at,
      subjectId: req.expenseId,
      before: { revision: cur.revision, expectedRevision: req.expectedRevision },
    });
    return op.commit({ revision: next.revision, doc: wire(next) }, next.revision);
  });
}
