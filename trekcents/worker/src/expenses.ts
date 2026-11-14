// Expense commands (spec 4.1, 4.2, 6.2, 6.3; AT-020/021/034), ported from functions/src/expenses.ts.
// Group-level serialization: every expense write takes the group's next change seq (see command.ts), so it
// cannot interleave with a join-date change or category archive that was validated against older state.
import {
  checkExpenseInGroup, isBuiltInCategory, parseCreateExpense, parseDeleteExpense, parseUpdateExpense, type ExpenseFields,
} from '../../src/domain/expenseCommands';
import type { ExpenseDoc } from '../../src/domain/schema';
import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { isShareMode } from '../../src/domain/allocate';
import { WRITE, accessGuard, requireAccess } from './access';
import { createRequestStmts, expenseBinding, newExpenseReview, pendingSubjectRequest } from './approvals';
import { assertDirectAllowed, assertStillApproved, decide, type Change } from './policy';
import {
  auditStmt, beginOperation, canonical, changeStmts, guardedBump, parse, recordOperation, withRetry, type Finalize, type Operation, type Versioned,
  RATES, consumeRate,
} from './command';
import { serverAccepts } from './config';
import { participantDoc, type GroupRow, type ParticipantRow } from './docs';
import type { Env } from './env';
import { commandError } from './errors';
import { errorName, log } from './log';
import { sendPush, uidTokens } from './push';
import { afterCreate } from './membership';

type Defer = (p: Promise<unknown>) => void;

interface ExpenseRow { doc_json: string; revision: number }
const readDoc = (r: ExpenseRow) => JSON.parse(r.doc_json) as ExpenseDoc;
const serverVersion = (doc: ExpenseDoc) => ({ server: { revision: doc.revision, doc } });

async function loadExpense(db: D1Database, groupId: string, expenseId: string) {
  const row = await db.prepare('SELECT doc_json, revision FROM expenses WHERE group_id = ? AND expense_id = ?')
    .bind(groupId, expenseId).first<ExpenseRow>();
  return row ? readDoc(row) : null;
}

// Returns the group's next change seq, the version token the batch will assert.
async function checkAgainstGroup(db: D1Database, groupId: string, e: ExpenseFields): Promise<number> {
  const group = await db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(groupId).first<GroupRow>();
  if (!group) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const { results } = await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>();
  const problem = checkExpenseInGroup(
    e, { groupCurrencyCode: group.currency_code, accountingStartDate: group.start_date }, results.map(participantDoc),
  );
  if (problem?.code === 'PAYER_BEFORE_JOIN') {
    throw commandError('failed-precondition', 'PAYER_BEFORE_JOIN', 'Payer had not joined yet.', { date: problem.date });
  }
  if (problem) throw commandError('invalid-argument', 'INVALID_ARGUMENT', `Invalid ${problem.field}`);
  if (!isBuiltInCategory(e.categoryId)) {
    const cat = await db.prepare('SELECT archived_at FROM categories WHERE group_id = ? AND category_id = ?')
      .bind(groupId, e.categoryId).first<{ archived_at: number | null }>();
    if (!cat || cat.archived_at != null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid categoryId');
  }
  // The expense syncs before its photo uploads, so a missing receipt row is normal; one that exists must be this expense's.
  if (e.receiptId !== undefined) {
    const r = await db.prepare('SELECT expense_id FROM receipts WHERE group_id = ? AND receipt_id = ?')
      .bind(groupId, e.receiptId).first<{ expense_id: string | null }>();
    if (r && r.expense_id !== e.expenseId) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid receiptId');
  }
  return group.next_seq;
}

// Share-mode splits and several payers are stored only while the server has advancedSplits on, before any lookup
// (spec 18, decision 1).
export function assertShapeAccepted(env: Env, e: ExpenseFields) {
  if (isShareMode(e.splitMode) && !serverAccepts(env, 'advancedSplits')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid splitMode');
  if (e.payerContributions && !serverAccepts(env, 'advancedSplits')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid payerContributions');
}

export function buildDoc(
  groupId: string, e: ExpenseFields, created: { createdByUid: string; createdAt: number },
  stamp: { operationId: string; revision: number; at: number; uid: string },
): ExpenseDoc {
  return {
    ...e, groupId, schemaVersion: 2, ...created,
    // The last operation that wrote this version; the ledger dedupes retries.
    clientOperationId: stamp.operationId, deletedAt: null,
    revision: stamp.revision, updatedAt: stamp.at, updatedByUid: stamp.uid,
  };
}

const cols = (d: ExpenseDoc) => [d.payerParticipantId, d.expenseDate, d.categoryId, d.receiptId ?? null] as const;

// The whole expense as the audit log keeps it, so history can show exactly what changed (src/domain/history.ts).
// The operation id is retry plumbing, not something a person changed.
export const snapshot = (d: ExpenseDoc): Record<string, unknown> => {
  const { clientOperationId: _op, ...rest } = d;
  return rest;
};

const PUSH_BODY = {
  changed: 'An expense you added or paid was changed.',
  deleted: 'An expense you added or paid was deleted.',
  restored: 'An expense you added or paid was restored.',
} as const;

// Tells the expense's author and payer (when that person is linked to an account) that someone else touched it.
// Best effort, after the write committed; generic text only, because lock screens show it.
async function notifyExpense(env: Env, groupId: string, actorUid: string, doc: ExpenseDoc, kind: keyof typeof PUSH_BODY, now: number) {
  const payer = await env.DB.prepare('SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = ?')
    .bind(groupId, doc.payerParticipantId).first<{ claimed_by_uid: string | null }>();
  const uids = [...new Set([doc.createdByUid, payer?.claimed_by_uid ?? null])].filter((u): u is string => !!u && u !== actorUid);
  await sendPush(env, await uidTokens(env, groupId, uids).catch(() => []),
    { body: PUSH_BODY[kind], kind: 'expense', groupId, topic: 'expenses' }, now);
}

function pushAfter(env: Env, groupId: string, uid: string, doc: ExpenseDoc, kind: keyof typeof PUSH_BODY, now: number, defer?: Defer) {
  const task = notifyExpense(env, groupId, uid, doc, kind, now).catch((e) => log('expense-push-failed', { name: errorName(e) }));
  if (defer) defer(task); else return task;
}

// Inserts a finished expense row, for entries the server itself writes (balance adjustments).
export const insertExpenseStmt = (db: D1Database, doc: ExpenseDoc, now: number, uid: string, operationId: string) =>
  db.prepare(`INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, category_id, receipt_id, deleted_at, doc_json,
      revision, created_at, created_by, updated_at, updated_by, client_operation_id) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?, ?)`)
    .bind(doc.groupId, doc.expenseId, ...cols(doc), JSON.stringify(doc), now, uid, now, uid, operationId);

type ApprovalResult = Versioned<{ approvalRequestId: string }>;
const approvalRequired = (requestId: string): never => {
  throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'Waiting for the others to agree.', { requestId });
};
function expenseReplay(result: Versioned<ExpenseDoc> | ApprovalResult): Versioned<ExpenseDoc> {
  if ('approvalRequestId' in result.doc) return approvalRequired(result.doc.approvalRequestId);
  return { revision: result.revision, doc: result.doc };
}

// File the request and bind the original operation to its response in the same batch.
async function awaitAgreement(env: Env, kind: 'EXPENSE_CREATE' | 'EXPENSE_RESTORE', op: Operation, requestHash: string, accessRevision: number, seq: number,
  doc: ExpenseDoc, voters: string[], payload: Record<string, unknown>, now: number, defer?: Defer): Promise<never> {
  const db = env.DB;
  const { groupId, uid } = op;
  const open = await pendingSubjectRequest(db, groupId, doc.expenseId, kind);
  if (open) {
    const filed = JSON.parse(open.payload_json) as Record<string, unknown>;
    if (open.requested_by !== uid || filed.operationId !== op.operationId) {
      throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A request is already open.', { reason: 'CHANGE_ALREADY_REQUESTED', requestId: open.request_id });
    }
    // Requests filed before operation replies were recorded can still be replayed with the original inputs.
    if (Object.keys(payload).some((key) => canonical(filed[key]) !== canonical(payload[key]))) {
      throw commandError('already-exists', 'OPERATION_REUSED', 'Operation id already used.');
    }
    await recordOperation(db, op, requestHash, { revision: 1, doc: { approvalRequestId: open.request_id } }, now).run();
    return approvalRequired(open.request_id);
  }
  const id = crypto.randomUUID();
  const review = await newExpenseReview(db, groupId, doc);
  await db.batch([
    accessGuard(db, groupId, uid, accessRevision),
    // The expense and the policy reads must still describe the same group state.
    guardedBump(db, 'groups', 'next_seq', 'group_id = ?', seq, seq, [groupId]),
    ...createRequestStmts(db, groupId, { id, kind, subjectId: doc.expenseId, requestedBy: uid, now, voters: [...new Set([...voters, uid])].sort(),
      payload: { ...payload, names: review.names, review, summary: { description: doc.description, amountMinor: doc.convertedGroupAmountMinor, expenseDate: doc.expenseDate },
        bound: await expenseBinding(db, groupId, [doc]), threshold: 'all' } }),
    recordOperation(db, op, requestHash, { revision: 1, doc: { approvalRequestId: id } }, now),
  ]);
  await afterCreate(env, id, uid, now, defer);
  return approvalRequired(id);
}

// A payment claimed by someone other than its receiver is only filed here as a request; the receiver's confirmation (or an
// approved request, `approved`) is what puts it in the ledger.
// A recorded repayment closes the open settlement request for the same pair when it covers the asked amount (same transaction as
// the repayment). A smaller payment leaves the request open. Requests never affect balances, so this only tidies the inbox.
function closeMatchingRequests(db: Env['DB'], groupId: string, doc: ExpenseDoc, now: number) {
  if (doc.categoryId !== SETTLEMENT_CATEGORY || doc.explicitParticipantIds?.length !== 1) return [];
  return [db.prepare("UPDATE settlement_requests SET status = 'SUPERSEDED', updated_at = ? WHERE group_id = ? AND from_participant_id = ? AND to_participant_id = ? AND status = 'OPEN' AND amount_minor <= ?")
    .bind(now, groupId, doc.payerParticipantId, doc.explicitParticipantIds[0], doc.convertedGroupAmountMinor)];
}

// Budgets for ordinary ledger writes, per account and per group, so one compromised editor can't flood D1, the audit
// log and notifications. Approved change requests were already counted when they were filed.
async function consumeLedgerRate(db: Env['DB'], uid: string, groupId: string, now: number) {
  await consumeRate(db, RATES.ledgerWriteUid, uid, now);
  await consumeRate(db, RATES.ledgerWriteGroup, groupId, now);
}

export async function createExpense(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ExpenseDoc>> {
  const db = env.DB;
  const req = parse(parseCreateExpense, data);
  assertShapeAccepted(env, req.expense);
  await requireAccess(db, uid, req.groupId, WRITE);
  if (!approved) await consumeLedgerRate(db, uid, req.groupId, now);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'createExpense', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ExpenseDoc> | ApprovalResult>(db, op);
    if ('replay' in begun) return expenseReplay(begun.replay);
    // Ids are minted once per add sheet, so an existing one is another operation's expense.
    const cur = await loadExpense(db, req.groupId, req.expense.expenseId);
    if (cur) throw commandError('aborted', 'CONFLICT', 'Expense exists.', serverVersion(cur));
    const seq = await checkAgainstGroup(db, req.groupId, req.expense);

    const doc = buildDoc(req.groupId, req.expense, { createdByUid: uid, createdAt: now }, { operationId: req.operationId, revision: 1, at: now, uid });
    // The payment policy (policy.ts): a payment someone else must confirm is filed as a request, not written.
    const change: Change = { groupId: req.groupId, action: 'create', cur: null, next: doc, actorUid: uid, now };
    if (!approved) {
      const v = await decide(db, change, 'direct');
      if (!v.immediate) await awaitAgreement(env, 'EXPENSE_CREATE', op, begun.requestHash, me.revision, seq, doc, v.voters, { expense: req.expense, operationId: req.operationId }, now, defer);
    } else {
      await assertStillApproved(db, change, fin?.approvers, bound); // e.g. a receiver who left since it was approved: RECEIVER_LEFT
    }
    await fin?.recheck();
    const result: Versioned<ExpenseDoc> = { revision: 1, doc };
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      db.prepare(`INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, category_id, receipt_id, deleted_at, doc_json,
          revision, created_at, created_by, updated_at, updated_by, client_operation_id) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?, ?)`)
        .bind(req.groupId, doc.expenseId, ...cols(doc), JSON.stringify(doc), now, uid, now, uid, req.operationId),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'expense', entityId: doc.expenseId, revision: 1 }]),
      ...closeMatchingRequests(db, req.groupId, doc, now),
      auditStmt(db, { groupId: req.groupId, type: 'EXPENSE_CREATED', actorUid: uid, at: now, subjectId: doc.expenseId,
        after: snapshot(doc) }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    return result;
  });
}

// Stale revisions are a typed CONFLICT carrying the server version (spec 6.3).
// `approved` is set only by a change request whose voters all agreed (membership.ts).
export async function updateExpense(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ExpenseDoc>> {
  const db = env.DB;
  const req = parse(parseUpdateExpense, data);
  assertShapeAccepted(env, req.expense);
  await requireAccess(db, uid, req.groupId, WRITE);
  if (!approved) await consumeLedgerRate(db, uid, req.groupId, now);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'updateExpense', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ExpenseDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const cur = await loadExpense(db, req.groupId, req.expense.expenseId);
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    // Deletion wins over an edit; a blind retry never resurrects it.
    if (cur.deletedAt != null) throw commandError('failed-precondition', 'EXPENSE_DELETED', 'Expense was deleted.', serverVersion(cur));
    if (cur.revision !== req.expectedRevision) throw commandError('aborted', 'CONFLICT', 'Expense changed.', serverVersion(cur));
    const seq = await checkAgainstGroup(db, req.groupId, req.expense);

    const revision = cur.revision + 1;
    const next = buildDoc(req.groupId, req.expense, { createdByUid: cur.createdByUid, createdAt: cur.createdAt as number },
      { operationId: req.operationId, revision, at: now, uid });
    // Read after the group's seq above, so a change landing in between fails the batch instead of slipping past this check.
    const change: Change = { groupId: req.groupId, action: 'update', cur, next, actorUid: uid, now };
    if (!approved) await assertDirectAllowed(db, change);
    else await assertStillApproved(db, change, fin?.approvers, bound); // the same rule holds for approved changes
    await fin?.recheck();
    const result: Versioned<ExpenseDoc> = { revision, doc: next };
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'expenses', 'revision', 'group_id = ? AND expense_id = ?', cur.revision, revision, [req.groupId, next.expenseId],
        'payer_participant_id = ?, expense_date = ?, category_id = ?, receipt_id = ?, doc_json = ?, updated_at = ?, updated_by = ?, client_operation_id = ?',
        [...cols(next), JSON.stringify(next), now, uid, req.operationId]),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'expense', entityId: next.expenseId, revision }]),
      auditStmt(db, { groupId: req.groupId, type: 'EXPENSE_UPDATED', actorUid: uid, at: now, subjectId: next.expenseId,
        before: snapshot(cur), after: snapshot(next) }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    await pushAfter(env, req.groupId, uid, next, 'changed', now, defer);
    return result;
  });
}

// Tombstone, not removal (spec 4.1). Deletion beats edits it hasn't seen, so a stale expectedRevision does not block it.
export async function deleteExpense(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ExpenseDoc>> {
  const db = env.DB;
  const req = parse(parseDeleteExpense, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  if (!approved) await consumeLedgerRate(db, uid, req.groupId, now);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'deleteExpense', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ExpenseDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const cur = await loadExpense(db, req.groupId, req.expenseId);
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    // Two phones deleting the same expense both succeed.
    if (cur.deletedAt != null) {
      const same: Versioned<ExpenseDoc> = { revision: cur.revision, doc: cur };
      await recordOperation(db, op, begun.requestHash, same, now).run();
      return same;
    }
    const group = await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(req.groupId).first<{ next_seq: number }>();
    const seq = group!.next_seq;
    const change: Change = { groupId: req.groupId, action: 'delete', cur, next: null, actorUid: uid, now };
    if (!approved) {
      await assertDirectAllowed(db, change);
    } else {
      // Voters approved deleting one exact version (its amounts were in the review); a later edit makes that consent stale.
      if (cur.revision !== req.expectedRevision) throw commandError('failed-precondition', 'REQUEST_STALE', 'The expense changed after it was reviewed.');
      await assertStillApproved(db, change, fin?.approvers, bound);
    }
    const revision = cur.revision + 1;
    const next: ExpenseDoc = { ...cur, deletedAt: now, clientOperationId: req.operationId, revision, updatedAt: now, updatedByUid: uid };
    await fin?.recheck();
    const result: Versioned<ExpenseDoc> = { revision, doc: next };
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'expenses', 'revision', 'group_id = ? AND expense_id = ?', cur.revision, revision, [req.groupId, req.expenseId],
        'deleted_at = ?, doc_json = ?, updated_at = ?, updated_by = ?, client_operation_id = ?',
        [now, JSON.stringify(next), now, uid, req.operationId]),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'expense', entityId: req.expenseId, revision }]),
      auditStmt(db, { groupId: req.groupId, type: 'EXPENSE_DELETED', actorUid: uid, at: now, subjectId: req.expenseId,
        before: snapshot(cur), after: { revision, deletedAt: now, expectedRevision: req.expectedRevision } }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    await pushAfter(env, req.groupId, uid, next, 'deleted', now, defer);
    return result;
  });
}

// Undoes a delete from history. It must still fit the group as it is now (payer's join date, category not
// archived); a photo that was purged after the delete is dropped rather than left dangling.
export async function restoreExpense(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ExpenseDoc>> {
  const db = env.DB;
  const req = parse(parseDeleteExpense, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  if (!approved) await consumeLedgerRate(db, uid, req.groupId, now);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'restoreExpense', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ExpenseDoc> | ApprovalResult>(db, op);
    if ('replay' in begun) return expenseReplay(begun.replay);
    const cur = await loadExpense(db, req.groupId, req.expenseId);
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    // Already back (another phone restored it): same answer as a repeat delete.
    if (cur.deletedAt == null) {
      const same: Versioned<ExpenseDoc> = { revision: cur.revision, doc: cur };
      await recordOperation(db, op, begun.requestHash, same, now).run();
      return same;
    }
    if (cur.revision !== req.expectedRevision) throw commandError('aborted', 'CONFLICT', 'Expense changed.', serverVersion(cur));
    const { receiptId, ...fields } = cur;
    const keepPhoto = receiptId !== undefined
      && await db.prepare('SELECT 1 AS x FROM receipts WHERE group_id = ? AND receipt_id = ?').bind(req.groupId, receiptId).first();
    const restored = keepPhoto ? cur : fields;
    const seq = await checkAgainstGroup(db, req.groupId, restored as ExpenseFields);

    const revision = cur.revision + 1;
    const next: ExpenseDoc = { ...restored, deletedAt: null, clientOperationId: req.operationId, revision, updatedAt: now, updatedByUid: uid };
    // Putting an expense back brings other people's debts back, so it needs the same agreement as deleting it did, and a
    // payment needs its receiver again (policy.ts).
    const change: Change = { groupId: req.groupId, action: 'restore', cur: null, next, actorUid: uid, now };
    if (!approved) {
      const v = await decide(db, change, 'direct');
      if (!v.immediate) await awaitAgreement(env, 'EXPENSE_RESTORE', op, begun.requestHash, me.revision, seq, next, v.voters, { expenseId: req.expenseId, expectedRevision: req.expectedRevision, operationId: req.operationId }, now, defer);
    } else {
      await assertStillApproved(db, change, fin?.approvers, bound);
    }
    await fin?.recheck();
    const result: Versioned<ExpenseDoc> = { revision, doc: next };
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'expenses', 'revision', 'group_id = ? AND expense_id = ?', cur.revision, revision, [req.groupId, req.expenseId],
        'deleted_at = NULL, receipt_id = ?, doc_json = ?, updated_at = ?, updated_by = ?, client_operation_id = ?',
        [next.receiptId ?? null, JSON.stringify(next), now, uid, req.operationId]),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'expense', entityId: req.expenseId, revision }]),
      auditStmt(db, { groupId: req.groupId, type: 'EXPENSE_RESTORED', actorUid: uid, at: now, subjectId: req.expenseId,
        before: { revision: cur.revision, deletedAt: cur.deletedAt }, after: snapshot(next) }, seq),
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    await pushAfter(env, req.groupId, uid, next, 'restored', now, defer);
    return result;
  });
}
