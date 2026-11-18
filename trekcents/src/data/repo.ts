// Local repository: the only way the UI reads or changes group data (spec 6.1).
// Every user-visible change and its outbox row commit in one exclusive
// transaction, so "Saved on this phone" is only shown once both are durable.
import { checkNewCategory, type CategoryInput, type CategoryPatch } from '../domain/categoryCommands';
import { normalize } from '../domain/categories';
import { clearRecurringOverlay, readRecurring, serverRecurringRevision, upsertRecurring, writeRecurringOverlay } from './recurringStore';
import { MAX_RECURRING, parseRecurringFields, recurringPeopleProblem, type RecurringFields } from '../domain/recurringCommands';
import { dueOccurrences, isRule, occurrenceExpenseId } from '../domain/recurrence';
import { clearCategoryOverlay, readCategories, readCategorySettings, upsertCategorySetting, writeCategoryOverlay, type CategoryEntity, type CategorySettingDoc } from './categoryStore';
import { participationBoundary } from '../domain/allocate';
import { todayIn, type LocalDate } from '../domain/dates';
import { LIMITS, nextEffectiveFrom, type AddParticipantRequest, type UpdateParticipantRequest } from '../domain/groupCommands';
import type { CategoryDoc, CategoryOverrideDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc, RecurringDoc } from '../domain/schema';
import { findDuplicateReceipt } from '../domain/receiptDuplicate';
import { summarize, type GroupSummary } from '../domain/settle';
import { balanceExpenses, type WaitingPayment } from '../domain/pendingPayments';
import { confirmsOnServer } from './sample';
import { newOpStatus, transition, userStatus, type OpState, type OpStatus, type UserSyncStatus } from './outbox';
import type { RequestResolvedDoc } from '../domain/apiContract';
import type { DataDeps, SqlDb, SqlExecutor } from './sql';

// What the phone knows about an expense before the server stamps it.
export type ExpenseInput = Omit<
  ExpenseDoc,
  'revision' | 'updatedAt' | 'updatedByUid' | 'createdAt' | 'createdByUid' | 'clientOperationId' | 'schemaVersion'
>;

export type EntityType = 'expense' | 'participant' | 'recurring' | CategoryEntity;
export type OpType = 'create' | 'update' | 'delete';

export interface OutboxRow {
  local_sequence: number;
  client_operation_id: string;
  uid: string;
  group_id: string;
  entity_type: EntityType;
  entity_id: string;
  op_type: OpType;
  payload_json: string;
  content_hash: string;
  expected_revision: number | null;
  state: OpState;
  attempts: number;
  next_attempt_at: number;
  last_error_code: string | null;
  last_error_message: string | null;
  created_at: number;
  updated_at: number;
  approval_request_id?: string | null;
}

interface ExpenseRow {
  group_id: string;
  expense_id: string;
  server_json: string | null;
  server_revision: number | null;
  local_json: string | null;
  local_deleted: number;
  local_uid: string | null;
}

export interface ExpenseView {
  expense: ExpenseInput;
  deleted: boolean;
  status: UserSyncStatus;
  reason: string | null;
  // Why it needs attention (the outbox's last_error_code, e.g. APPROVAL_SENT): lets the list say "Waiting for Asha".
  attentionCode?: string | null;
  serverRevision: number | null;
  receipt: ReceiptView | null;
  // The server's copy (null until it first syncs): what balances count while a payment change awaits confirmation.
  confirmed: ExpenseDoc | null;
  // Who added it and who last changed it, from the server copy (null until it first syncs).
  authorship:Pick<ExpenseDoc, 'revision' | 'createdAt' | 'createdByUid' | 'updatedByUid' | 'updatedAt'> | null;
}

/** The expense an edit started from: its server revision, and whether my own change was still queued then. */
export interface EditBase {
  revision: number | null;
  chained: boolean;
}

/** Someone else's change reached this phone while the edit was open; nothing was saved. */
export class ExpenseChangedError extends Error {
  constructor(readonly revision: number | null) {
    super('Expense changed while editing');
    this.name = 'ExpenseChangedError';
  }
}

// "Photo waiting / failed" (spec 9.1) is separate from the expense's own
// status: the expense can be synced while its photo is still uploading.
export interface ReceiptView {
  receiptId: string;
  status: 'WAITING' | 'READY' | 'FAILED';
  onThisPhone: boolean; // bytes are here, so Retry is possible
  reason: string | null;
}

// Produced by src/data/receiptFiles.ts after the copy into app storage.
export interface LocalReceipt {
  receiptId: string;
  localUri: string;
  sha256: string;
  byteSize: number;
}

export interface GroupDashboard {
  summary: GroupSummary;
  // Expenses whose local change the server has not confirmed and that the summary includes (AT-044).
  pendingCount: number;
  // Payment changes left out of the summary until the receiver confirms them (domain/pendingPayments.ts).
  waitingPayments: WaitingPayment[];
  attentionCount: number;
}

export interface SaveResult {
  clientOperationId: string;
  duplicate: boolean; // same operation already saved (double tap, AT-033)
}

// Ids are minted once when the add sheet opens and reused for every tap and
// retry, so neither a double tap nor a timeout can mint a second expense.
export function newExpenseDraftIds(deps: Pick<DataDeps, 'uuid'>) {
  return { expenseId: deps.uuid(), clientOperationId: deps.uuid() };
}

export function rowStatus(r: OutboxRow): OpStatus {
  return {
    state: r.state,
    attempts: r.attempts,
    nextAttemptAt: r.next_attempt_at,
    lastErrorCode: r.last_error_code,
    lastErrorMessage: r.last_error_message,
  };
}

export async function writeStatus(txn: SqlExecutor, seq: number, s: OpStatus, now: number) {
  await txn.runAsync(
    `UPDATE sync_outbox SET state = ?, attempts = ?, next_attempt_at = ?, last_error_code = ?,
       last_error_message = ?, updated_at = ? WHERE local_sequence = ?`,
    [s.state, s.attempts, s.nextAttemptAt, s.lastErrorCode, s.lastErrorMessage, now, seq],
  );
}

const UNSYNCED = `state != 'SYNCED'`;

// Sorted-key JSON so the content hash is stable across devices and runs.
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return (
      '{' +
      Object.keys(o)
        .filter((k) => o[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k]))
        .join(',') +
      '}'
    );
  }
  return JSON.stringify(value);
}

function checkExpense(e: ExpenseInput) {
  if (!Number.isSafeInteger(e.convertedGroupAmountMinor) || e.convertedGroupAmountMinor <= 0) {
    throw new Error('convertedGroupAmountMinor must be a positive safe integer');
  }
  if (!Number.isSafeInteger(e.originalAmountMinor) || e.originalAmountMinor <= 0) {
    throw new Error('originalAmountMinor must be a positive safe integer');
  }
  if (!e.groupId || !e.expenseId) throw new Error('groupId and expenseId are required');
}

function checkReceipt(e: ExpenseInput, r: LocalReceipt | undefined) {
  if (r && e.receiptId !== r.receiptId) throw new Error('expense.receiptId must name the attached receipt');
}

// The caller copied the photo into app storage first (receiptFiles.ts); a
// transient picker URI would not survive a relaunch (spec 6.4).
async function insertReceipt(txn: SqlExecutor, uid: string, e: ExpenseInput, r: LocalReceipt, now: number) {
  await txn.runAsync(
    `INSERT INTO receipt_local (receipt_id, uid, group_id, expense_id, local_uri, sha256, byte_size, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (receipt_id) DO NOTHING`,
    [r.receiptId, uid, e.groupId, e.expenseId, r.localUri, r.sha256, r.byteSize, now, now],
  );
}

export function createRepo(db: SqlDb, deps: DataDeps) {
  interface NewOp {
    uid: string;
    clientOperationId: string;
    groupId: string;
    entityType: EntityType;
    entityId: string;
    opType: OpType;
    payload: unknown;
  }

  async function hashOf(op: NewOp) {
    return deps.sha256Hex(canonicalJson({ opType: op.opType, entityId: op.entityId, payload: op.payload }));
  }

  // Returns false when this operation id is already saved with the same content.
  async function insertOp(txn: SqlExecutor, op: NewOp, hash: string, expected: number | null, now: number) {
    const existing = await txn.getFirstAsync<{ content_hash: string }>(
      'SELECT content_hash FROM sync_outbox WHERE client_operation_id = ?',
      [op.clientOperationId],
    );
    if (existing) {
      if (existing.content_hash !== hash) throw new Error('clientOperationId reused with different content');
      return false;
    }
    const s = newOpStatus();
    await txn.runAsync(
      `INSERT INTO sync_outbox (client_operation_id, uid, group_id, entity_type, entity_id, op_type,
         payload_json, content_hash, expected_revision, state, attempts, next_attempt_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        op.clientOperationId, op.uid, op.groupId, op.entityType, op.entityId, op.opType,
        JSON.stringify(op.payload), hash, expected, s.state, s.attempts, s.nextAttemptAt, now, now,
      ],
    );
    return true;
  }

  // An edit made while an earlier change to the same entity is still queued
  // chains on that change's result revision (filled in on its ACK).
  async function expectedRevisionFor(txn: SqlExecutor, groupId: string, type: EntityType, id: string, serverRevision: number | null, uid: string) {
    const pending = await txn.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sync_outbox WHERE group_id = ? AND entity_type = ? AND entity_id = ? AND uid = ? AND ${UNSYNCED}`,
      [groupId, type, id, uid],
    );
    return pending && pending.n > 0 ? null : serverRevision;
  }

  async function getExpenseRow(ex: SqlExecutor, groupId: string, expenseId: string) {
    return ex.getFirstAsync<ExpenseRow>('SELECT * FROM expenses WHERE group_id = ? AND expense_id = ?', [groupId, expenseId]);
  }

  async function save(op: NewOp, write: (txn: SqlExecutor, hash: string, now: number) => Promise<boolean>): Promise<SaveResult> {
    const hash = await hashOf(op);
    let duplicate = false;
    await db.withExclusiveTransactionAsync(async (txn) => {
      duplicate = !(await write(txn, hash, deps.now()));
    });
    return { clientOperationId: op.clientOperationId, duplicate };
  }

  const api = {
    async addExpense(
      uid: string,
      expense: ExpenseInput,
      clientOperationId: string,
      receipt?: LocalReceipt,
    ): Promise<SaveResult> {
      checkExpense(expense);
      checkReceipt(expense, receipt);
      const op: NewOp = {
        uid, clientOperationId, groupId: expense.groupId, entityType: 'expense',
        entityId: expense.expenseId, opType: 'create', payload: expense,
      };
      return save(op, async (txn, hash, now) => {
        if (!(await insertOp(txn, op, hash, 0, now))) return false;
        if (await getExpenseRow(txn, expense.groupId, expense.expenseId)) throw new Error('Expense already exists');
        await txn.runAsync(
          `INSERT INTO expenses (group_id, expense_id, local_json, local_deleted, local_uid) VALUES (?, ?, ?, 0, ?)`,
          [expense.groupId, expense.expenseId, JSON.stringify(expense), uid],
        );
        if (receipt) await insertReceipt(txn, uid, expense, receipt, now);
        return true;
      });
    },

    // Replace photo: pass the new receipt with expense.receiptId set to it.
    // Remove photo: no receiptId. Either way the old local copy is dropped.
    // `base` is what the edit screen started from. Without it, a draft opened before someone else's change would be
    // sent as if it were based on their newer revision, and the server's conflict check would pass (silent overwrite).
    async updateExpense(uid: string, expense: ExpenseInput, clientOperationId: string, receipt?: LocalReceipt, base?: EditBase): Promise<SaveResult> {
      checkExpense(expense);
      checkReceipt(expense, receipt);
      const op: NewOp = {
        uid, clientOperationId, groupId: expense.groupId, entityType: 'expense',
        entityId: expense.expenseId, opType: 'update', payload: expense,
      };
      return save(op, async (txn, hash, now) => {
        const row = await getExpenseRow(txn, expense.groupId, expense.expenseId);
        if (!row) throw new Error('Unknown expense');
        if (row.local_deleted || (row.server_json && JSON.parse(row.server_json).deletedAt)) {
          throw new Error('Expense was deleted');
        }
        const expected = await expectedRevisionFor(txn, op.groupId, 'expense', op.entityId, row.server_revision, uid);
        // Still queued behind my own unsent change: it chains, and the first queued change carries the conflict check.
        if (base && expected !== null && row.server_revision !== base.revision) {
          // My own queued change landing while I edit is not someone else's change.
          const landedMine = base.chained && row.server_json !== null && (JSON.parse(row.server_json) as ExpenseDoc).updatedByUid === uid;
          if (!landedMine) throw new ExpenseChangedError(row.server_revision);
        }
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        await txn.runAsync(
          'UPDATE expenses SET local_json = ?, local_uid = ? WHERE group_id = ? AND expense_id = ?',
          [JSON.stringify(expense), uid, expense.groupId, expense.expenseId],
        );
        await txn.runAsync(
          `DELETE FROM receipt_local WHERE uid = ? AND group_id = ? AND expense_id = ? AND receipt_id IS NOT ?`,
          [uid, expense.groupId, expense.expenseId, expense.receiptId ?? null],
        );
        if (receipt) await insertReceipt(txn, uid, expense, receipt, now);
        return true;
      });
    },

    async addCategory(uid: string, groupId: string, input: CategoryInput, clientOperationId: string): Promise<SaveResult> {
      const payload = { ...input, label: input.label.trim() };
      const op: NewOp = { uid, groupId, clientOperationId, entityType: 'category', entityId: input.categoryId, opType: 'create', payload };
      return save(op, async (txn, hash, now) => {
        if (!(await insertOp(txn, op, hash, 0, now))) return false;
        await accountingStart(txn, groupId);
        const categories = await readCategories(txn, uid, groupId);
        if (categories.some((c) => c.categoryId === input.categoryId)) throw new Error('Category already exists');
        checkNewCategory(payload.label, categories);
        await writeCategoryOverlay(txn, uid, groupId, 'category', { ...payload, isBuiltIn: false, createdByUid: uid, revision: 0, updatedAt: now, updatedByUid: uid });
        return true;
      });
    },

    async updateCategory(uid: string, groupId: string, patch: CategoryPatch, clientOperationId: string): Promise<SaveResult> {
      const payload = { ...patch, ...(patch.label !== undefined ? { label: patch.label.trim() } : {}) };
      const op: NewOp = { uid, groupId, clientOperationId, entityType: 'category', entityId: patch.categoryId, opType: 'update', payload };
      return save(op, async (txn, hash, now) => {
        const categories = await readCategories(txn, uid, groupId);
        const cur = (await readCategorySettings<CategoryDoc>(txn, uid, groupId, 'category')).find((c) => c.categoryId === patch.categoryId);
        if (!cur || cur.isBuiltIn || cur.archivedAt != null) throw new Error('This custom category is unavailable.');
        if ((patch.label === undefined) === (patch.archive === undefined) || (patch.archive !== undefined && patch.archive !== true)) throw new Error('Choose rename or archive.');
        if (payload.label !== undefined) checkNewCategory(payload.label, categories, patch.categoryId);
        const server = await txn.getFirstAsync<{ server_revision: number }>('SELECT server_revision FROM category_settings WHERE group_id = ? AND entity_type = ? AND entity_id = ?', [groupId, 'category', patch.categoryId]);
        const expected = await expectedRevisionFor(txn, groupId, 'category', patch.categoryId, server?.server_revision ?? null, uid);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        await writeCategoryOverlay(txn, uid, groupId, 'category', { ...cur, ...(payload.label !== undefined ? { label: payload.label } : { archivedAt: now }), updatedAt: now, updatedByUid: uid });
        return true;
      });
    },

    // A deterministic id means two phones updating one phrase conflict, rather
    // than creating indistinguishable overrides. Clearing keeps a revision.
    async setCategoryOverride(uid: string, groupId: string, phraseText: string, choice: { categoryId: string | null } | { clear: true }, clientOperationId: string): Promise<SaveResult> {
      const phrase = normalize(phraseText);
      if (!phrase || phrase.length > 100 || phraseText.trim().length > 100) throw new Error('Use a meaningful phrase of at most 100 characters.');
      const overrideId = await deps.sha256Hex(phrase);
      const payload = { overrideId, phrase, ...choice };
      const op: NewOp = { uid, groupId, clientOperationId, entityType: 'categoryOverride', entityId: overrideId, opType: 'update', payload };
      return save(op, async (txn, hash, now) => {
        await accountingStart(txn, groupId);
        if ('categoryId' in choice && choice.categoryId !== null && !(await readCategories(txn, uid, groupId)).some((c) => c.categoryId === choice.categoryId && !c.archived)) throw new Error('Choose an active category.');
        const cur = (await readCategorySettings<CategoryOverrideDoc>(txn, uid, groupId, 'categoryOverride')).find((c) => c.overrideId === overrideId);
        const server = await txn.getFirstAsync<{ server_revision: number }>('SELECT server_revision FROM category_settings WHERE group_id = ? AND entity_type = ? AND entity_id = ?', [groupId, 'categoryOverride', overrideId]);
        const expected = await expectedRevisionFor(txn, groupId, 'categoryOverride', overrideId, server?.server_revision ?? 0, uid);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        await writeCategoryOverlay(txn, uid, groupId, 'categoryOverride', { overrideId, phrase, categoryId: 'clear' in choice ? null : choice.categoryId, cleared: 'clear' in choice, revision: cur?.revision ?? 0, updatedAt: now, updatedByUid: uid });
        return true;
      });
    },

    async categoryContext(uid: string, groupId: string) {
      const categories = await readCategories(db, uid, groupId);
      const overrides = (await readCategorySettings<CategoryOverrideDoc>(db, uid, groupId, 'categoryOverride')).filter((o) => !o.cleared);
      return { categories, overrides };
    },

    async listCategorySettings(uid: string, groupId: string): Promise<CategorySettingView[]> {
      const ops = await db.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type IN ('category', 'categoryOverride') AND ${UNSYNCED} ORDER BY local_sequence`, [uid, groupId]);
      const views: CategorySettingView[] = [];
      for (const type of ['category', 'categoryOverride'] as const) {
        for (const doc of await readCategorySettings(db, uid, groupId, type)) {
          const id = type === 'category' ? (doc as CategoryDoc).categoryId : (doc as CategoryOverrideDoc).overrideId;
          const mine = ops.filter((o) => o.entity_type === type && o.entity_id === id);
          views.push({ type, doc, ...combinedStatus(mine), attentionOperationId: mine.find((o) => o.state === 'NEEDS_ATTENTION')?.client_operation_id ?? null });
        }
      }
      return views;
    },

    async upsertServerCategory(groupId: string, doc: CategoryDoc) { await upsertCategorySetting(db, groupId, 'category', doc); },
    async upsertServerCategoryOverride(groupId: string, doc: CategoryOverrideDoc) { await upsertCategorySetting(db, groupId, 'categoryOverride', doc); },

    // Recurring templates (roadmap G, docs/RECURRING_PLAN.md). Checked as the Worker checks them; the server stamps
    // revision and authors. Adding an occurrence is an ordinary addExpense with occurrenceExpenseId.
    async addRecurring(uid: string, groupId: string, input: RecurringFields, clientOperationId: string): Promise<SaveResult> {
      const recurring = parseRecurringFields(input);
      const op: NewOp = { uid, groupId, clientOperationId, entityType: 'recurring', entityId: recurring.recurringId, opType: 'create', payload: { recurring } };
      return save(op, async (txn, hash, now) => {
        if (!(await insertOp(txn, op, hash, 0, now))) return false;
        const all = await readRecurring(txn, uid, groupId);
        if (all.some((r) => r.recurringId === recurring.recurringId)) throw new Error('Recurring expense already exists');
        if (all.filter((r) => r.archivedAt == null).length >= MAX_RECURRING) throw new Error(`A group can have at most ${MAX_RECURRING} recurring expenses.`);
        await checkRecurringRefs(txn, uid, groupId, recurring);
        await writeRecurringOverlay(txn, uid, groupId, { ...recurring, createdByUid: uid, revision: 0, updatedAt: now, updatedByUid: uid });
        return true;
      });
    },

    // Edit, Skip (doneThrough) and Stop (endDate) send the whole template again; Remove archives it.
    async updateRecurring(uid: string, groupId: string, change: { recurring: RecurringFields } | { recurringId: string; archive: true }, clientOperationId: string): Promise<SaveResult> {
      const recurring = 'recurring' in change ? parseRecurringFields(change.recurring) : null;
      const recurringId = recurring ? recurring.recurringId : (change as { recurringId: string }).recurringId;
      const payload = recurring ? { recurringId, recurring } : { recurringId, archive: true };
      const op: NewOp = { uid, groupId, clientOperationId, entityType: 'recurring', entityId: recurringId, opType: 'update', payload };
      return save(op, async (txn, hash, now) => {
        const cur = (await readRecurring(txn, uid, groupId)).find((r) => r.recurringId === recurringId);
        if (!cur || cur.archivedAt != null) throw new Error('This recurring expense is unavailable.');
        if (recurring) await checkRecurringRefs(txn, uid, groupId, recurring);
        const expected = await expectedRevisionFor(txn, groupId, 'recurring', recurringId, await serverRecurringRevision(txn, groupId, recurringId), uid);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        const stamp = { createdByUid: cur.createdByUid, revision: cur.revision, updatedAt: now, updatedByUid: uid };
        await writeRecurringOverlay(txn, uid, groupId, recurring ? { ...recurring, ...stamp } : { ...cur, ...stamp, archivedAt: now });
        return true;
      });
    },

    // Live templates (and a refused Remove, so it can be discarded), with the occurrences due today in the group's
    // time zone. An occurrence whose expense is already on this phone, deleted or not, is not due.
    async listRecurring(uid: string, groupId: string): Promise<RecurringView[]> {
      const g = await db.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', [groupId]);
      if (!g) return [];
      const today = todayIn((JSON.parse(g.server_json) as GroupDoc).accountingTimeZone, new Date(deps.now()));
      const ops = await db.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = 'recurring' AND ${UNSYNCED} ORDER BY local_sequence`, [uid, groupId]);
      const views: RecurringView[] = [];
      for (const doc of await readRecurring(db, uid, groupId)) {
        const mine = ops.filter((o) => o.entity_id === doc.recurringId);
        const status = combinedStatus(mine);
        if (doc.archivedAt != null && status.status !== 'NEEDS_ATTENTION') continue;
        let due: LocalDate[] = [];
        // A rule this build does not understand (a newer frequency) offers nothing: fail closed rather than guess dates.
        if (doc.archivedAt == null && isRule(doc)) {
          const prefix = `${doc.recurringId}-`;
          const present = new Set((await db.getAllAsync<{ expense_id: string }>(
            'SELECT expense_id FROM expenses WHERE group_id = ? AND substr(expense_id, 1, ?) = ? AND (server_json IS NOT NULL OR local_uid = ?)',
            [groupId, prefix.length, prefix, uid])).map((r) => r.expense_id));
          due = dueOccurrences(doc, doc.doneThrough, today, (d) => present.has(occurrenceExpenseId(doc.recurringId, d)));
        }
        views.push({ doc, due, ...status, attentionOperationId: mine.find((o) => o.state === 'NEEDS_ATTENTION')?.client_operation_id ?? null });
      }
      return views;
    },

    async upsertServerRecurring(groupId: string, doc: RecurringDoc) { await upsertRecurring(db, groupId, doc); },

    // "+ Add person" (spec 3.3). Ids come from the sheet's draft, like expenses.
    async addParticipant(uid: string, groupId: string, input: ParticipantInput, clientOperationId: string): Promise<SaveResult> {
      const op: NewOp = {
        uid, clientOperationId, groupId, entityType: 'participant', entityId: input.participantId, opType: 'create', payload: input,
      };
      return save(op, async (txn, hash, now) => {
        if (!(await insertOp(txn, op, hash, 0, now))) return false;
        const start = await accountingStart(txn, groupId);
        const known = await readParticipants(txn, groupId, uid);
        if (known.some((p) => p.participantId === input.participantId)) throw new Error('Participant already exists');
        if (known.length >= LIMITS.participants) throw new Error(`A group can have at most ${LIMITS.participants} people`);
        const eff = nextEffectiveFrom(input.joiningPolicy, input.effectiveFromDate, start);
        if (eff === null) throw new Error('Join date is before the group started');
        const doc: ParticipantDoc = {
          participantId: input.participantId,
          displayName: input.displayName,
          joiningPolicy: input.joiningPolicy,
          effectiveFromDate: eff,
          isActive: true,
          addedAt: now,
          addedByUid: uid,
          revision: 0,
          updatedAt: now,
          updatedByUid: uid,
        };
        await writeParticipantOverlay(txn, uid, groupId, doc);
        return true;
      });
    },

    // Rename, or "Share earlier costs too" (spec 3.3). Explicit splits are
    // stored on each expense, so only automatic splits follow (AT-006).
    async updateParticipant(uid: string, groupId: string, patch: ParticipantPatch, clientOperationId: string): Promise<SaveResult> {
      const op: NewOp = {
        uid, clientOperationId, groupId, entityType: 'participant', entityId: patch.participantId, opType: 'update', payload: patch,
      };
      return save(op, async (txn, hash, now) => {
        const cur = (await readParticipants(txn, groupId, uid)).find((p) => p.participantId === patch.participantId);
        if (!cur) throw new Error('Unknown participant');
        const server = await txn.getFirstAsync<{ server_revision: number }>(
          'SELECT server_revision FROM participants WHERE group_id = ? AND participant_id = ?',
          [groupId, patch.participantId],
        );
        const expected = await expectedRevisionFor(txn, groupId, 'participant', patch.participantId, server?.server_revision ?? null, uid);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        const start = await accountingStart(txn, groupId);
        const policy = patch.joiningPolicy ?? cur.joiningPolicy;
        const eff = nextEffectiveFrom(policy, patch.effectiveFromDate ?? cur.effectiveFromDate, start);
        if (eff === null) throw new Error('Join date is before the group started');
        // "Remove person" stops new automatic shares from a dated boundary (same rule as the server); earlier costs stay.
        let leftDate = cur.leftDate;
        if (patch.isActive === false && cur.isActive) {
          const g = JSON.parse((await txn.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', [groupId]))!.server_json) as GroupDoc;
          const rows = await txn.getAllAsync<ExpenseRow>('SELECT * FROM expenses WHERE group_id = ?', [groupId]);
          const docs = rows.flatMap((r) => { const j = r.local_json !== null && r.local_uid === uid ? r.local_json : r.server_json; return j ? [JSON.parse(j) as ExpenseDoc] : []; });
          leftDate = participationBoundary(cur.participantId, docs, await readParticipants(txn, groupId, uid), start, todayIn(g.accountingTimeZone, new Date(now)));
        }
        await writeParticipantOverlay(txn, uid, groupId, {
          ...cur,
          ...(leftDate !== undefined && { leftDate }),
          displayName: patch.displayName ?? cur.displayName,
          joiningPolicy: policy,
          effectiveFromDate: eff,
          isActive: patch.isActive ?? cur.isActive,
          updatedAt: now,
          updatedByUid: uid,
        });
        return true;
      });
    },

    // People with this account's unconfirmed changes applied, and their status.
    async listParticipants(uid: string, groupId: string): Promise<ParticipantView[]> {
      const ops = await db.getAllAsync<OutboxRow>(
        `SELECT * FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = 'participant' AND ${UNSYNCED}
         ORDER BY local_sequence`,
        [uid, groupId],
      );
      return (await readParticipants(db, groupId, uid)).map((participant) => {
        const mine = ops.filter((o) => o.entity_id === participant.participantId);
        const attention = mine.find((o) => o.state === 'NEEDS_ATTENTION') ?? null;
        return { participant, ...combinedStatus(mine), attentionOperationId: attention?.client_operation_id ?? null };
      });
    },

    async deleteExpense(uid: string, groupId: string, expenseId: string, clientOperationId: string): Promise<SaveResult> {
      const op: NewOp = {
        uid, clientOperationId, groupId, entityType: 'expense', entityId: expenseId, opType: 'delete',
        payload: { groupId, expenseId },
      };
      return save(op, async (txn, hash, now) => {
        const row = await getExpenseRow(txn, groupId, expenseId);
        if (!row) throw new Error('Unknown expense');
        const expected = await expectedRevisionFor(txn, groupId, 'expense', expenseId, row.server_revision, uid);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        await txn.runAsync(
          `UPDATE expenses SET local_json = COALESCE(local_json, server_json), local_deleted = 1, local_uid = ?
           WHERE group_id = ? AND expense_id = ?`,
          [uid, groupId, expenseId],
        );
        return true;
      });
    },

    // Listener upserts (read path). Older revisions never overwrite newer ones.
    async upsertServerGroup(groupId: string, doc: GroupDoc) {
      await db.runAsync(
        `INSERT INTO groups (group_id, server_json, server_revision) VALUES (?, ?, ?)
         ON CONFLICT (group_id) DO UPDATE SET server_json = excluded.server_json, server_revision = excluded.server_revision
         WHERE excluded.server_revision > groups.server_revision`,
        [groupId, JSON.stringify(doc), doc.revision],
      );
    },

    async upsertServerParticipant(groupId: string, doc: ParticipantDoc) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        await upsertServerParticipant(txn, groupId, doc.revision, doc);
        await reconcileApprovals(txn, groupId, deps.now(), 'participant', doc.participantId);
      });
    },

    async upsertServerExpense(doc: ExpenseDoc) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        await upsertServerExpense(txn, doc.groupId, doc.expenseId, doc.revision, doc);
        // Compatibility with parked creates from builds that did not save request IDs. An expense ID is minted once.
        const legacy = await txn.getAllAsync<OutboxRow>(
          `SELECT * FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense' AND entity_id = ? AND op_type = 'create'
             AND state = 'NEEDS_ATTENTION' AND last_error_code = 'APPROVAL_SENT' AND approval_request_id IS NULL`,
          [doc.groupId, doc.expenseId],
        );
        for (const r of legacy) await settleApprovedOp(txn, r, doc.revision);
        await reconcileApprovals(txn, doc.groupId, deps.now(), 'expense', doc.expenseId);
      });
    },

    async applyRequestResolved(groupId: string, doc: RequestResolvedDoc) {
      if (!['approved', 'rejected', 'cancelled', 'expired', 'stale'].includes(doc.status)) return;
      const type = doc.kind === 'PARTICIPANT_CHANGE' ? 'participant' : doc.kind.startsWith('EXPENSE_') ? 'expense' : null;
      if (!type || !doc.expenseId) return;
      const entityId = doc.expenseId;
      await db.withExclusiveTransactionAsync(async (txn) => {
        await txn.runAsync(`INSERT INTO request_results (group_id, request_id, entity_type, entity_id, doc_json) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (group_id, request_id) DO UPDATE SET doc_json = excluded.doc_json`, [groupId, doc.requestId, type, entityId, JSON.stringify(doc)]);
        await reconcileApprovals(txn, groupId, deps.now(), type, entityId);
      });
    },

    // Listener on groups/{g}/receipts. READY ends this phone's job for that
    // photo; FAILED after an upload means the server rejected the bytes.
    async upsertServerReceipt(groupId: string, doc: ReceiptDoc) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        const { changes } = await txn.runAsync(
          `INSERT INTO receipts (group_id, receipt_id, server_json, server_revision) VALUES (?, ?, ?, ?)
           ON CONFLICT (group_id, receipt_id) DO UPDATE SET server_json = excluded.server_json,
             server_revision = excluded.server_revision WHERE excluded.server_revision > receipts.server_revision`,
          [groupId, doc.receiptId, JSON.stringify(doc), doc.revision],
        );
        if (!changes) return;
        if (doc.status === 'READY') {
          await txn.runAsync('DELETE FROM receipt_local WHERE receipt_id = ? AND sha256 = ?', [doc.receiptId, doc.sha256]);
        } else if (doc.status === 'FAILED') {
          await txn.runAsync(
            `UPDATE receipt_local SET state = 'FAILED', last_error_code = ?, last_error_message = ?, updated_at = ?
             WHERE receipt_id = ? AND state = 'UPLOADED'`,
            [doc.failureCode ?? 'FAILED', receiptFailureMessage(doc.failureCode ?? null), deps.now(), doc.receiptId],
          );
        }
      });
    },

    async removeServerReceipt(groupId: string, receiptId: string) {
      await db.runAsync('DELETE FROM receipts WHERE group_id = ? AND receipt_id = ?', [groupId, receiptId]);
    },

    // Is this photo (same stored bytes) already on another live expense in the group? Uses only what this phone holds.
    async duplicateReceipt(groupId: string, sha256: string, views: readonly ExpenseView[], exceptExpenseId?: string) {
      const server = await db.getAllAsync<{ server_json: string }>('SELECT server_json FROM receipts WHERE group_id = ? AND server_json LIKE ?', [groupId, `%${sha256}%`]);
      const local = await db.getAllAsync<{ receipt_id: string; sha256: string }>('SELECT receipt_id, sha256 FROM receipt_local WHERE group_id = ? AND sha256 = ?', [groupId, sha256]);
      const hashed = [
        ...server.map((r) => JSON.parse(r.server_json) as ReceiptDoc),
        ...local.map((r) => ({ receiptId: r.receipt_id, sha256: r.sha256 })),
      ];
      if (!hashed.some((r) => r.sha256 === sha256)) return null;
      return findDuplicateReceipt(sha256, hashed, views.filter((v) => !v.deleted).map((v) => v.expense), exceptExpenseId);
    },

    async listExpenses(uid: string, groupId: string): Promise<ExpenseView[]> {
      const rows = await db.getAllAsync<ExpenseRow>('SELECT * FROM expenses WHERE group_id = ? ORDER BY expense_id', [groupId]);
      const ops = await db.getAllAsync<OutboxRow>(
        `SELECT * FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = 'expense' AND ${UNSYNCED}
         ORDER BY local_sequence`,
        [uid, groupId],
      );
      const opsByEntity = new Map<string, OutboxRow[]>();
      for (const o of ops) opsByEntity.set(o.entity_id, [...(opsByEntity.get(o.entity_id) ?? []), o]);
      const localReceipts = new Map(
        (
          await db.getAllAsync<ReceiptLocalRow>('SELECT * FROM receipt_local WHERE uid = ? AND group_id = ?', [uid, groupId])
        ).map((r) => [r.receipt_id, r]),
      );
      const serverReceipts = new Map(
        (
          await db.getAllAsync<{ receipt_id: string; server_json: string }>(
            'SELECT receipt_id, server_json FROM receipts WHERE group_id = ?',
            [groupId],
          )
        ).map((r) => [r.receipt_id, JSON.parse(r.server_json) as ReceiptDoc]),
      );

      const archived = new Set((await readCategories(db, uid, groupId)).filter((c) => c.archived).map((c) => c.categoryId));
      const views: ExpenseView[] = [];
      for (const r of rows) {
        // Another account's unsynced overlay is never shown (spec 6.2).
        const mine = r.local_json !== null && r.local_uid === uid;
        const json = mine ? r.local_json : r.server_json;
        if (!json) continue;
        const expense = JSON.parse(json) as ExpenseInput & { deletedAt?: unknown };
        const { status, reason } = combinedStatus(opsByEntity.get(r.expense_id) ?? []);
        const server = r.server_json ? (JSON.parse(r.server_json) as ExpenseDoc) : null;
        views.push({
          authorship: server && {
            revision: server.revision, createdAt: server.createdAt, createdByUid: server.createdByUid, updatedByUid: server.updatedByUid, updatedAt: server.updatedAt,
          },
          expense: archived.has(expense.categoryId) ? { ...expense, categoryId: 'other', categorySource: 'USER' } : expense,
          deleted: mine ? r.local_deleted === 1 : Boolean(expense.deletedAt),
          status,
          reason,
          serverRevision: r.server_revision,
          confirmed: server,
          receipt: expense.receiptId
            ? receiptView(expense.receiptId, localReceipts.get(expense.receiptId), serverReceipts.get(expense.receiptId))
            : null,
        });
      }
      return views.sort((a, b) =>
        a.expense.expenseDate === b.expense.expenseDate
          ? a.expense.expenseId.localeCompare(b.expense.expenseId)
          : a.expense.expenseDate.localeCompare(b.expense.expenseDate),
      );
    },

    // Totals include pending local changes, except payment changes someone else must confirm; the counts drive the badge (AT-044).
    async groupDashboard(uid: string, groupId: string): Promise<GroupDashboard> {
      const g = await db.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', [groupId]);
      if (!g) throw new Error('Unknown group');
      const group = JSON.parse(g.server_json) as GroupDoc;
      const participants = await readParticipants(db, groupId, uid);
      const views = await api.listExpenses(uid, groupId);
      const mine = await db.getFirstAsync<{ role: string }>('SELECT role FROM memberships WHERE uid = ? AND group_id = ?', [uid, groupId]);
      const { expenses, waiting, heldIds } = balanceExpenses(views, uid, participants, confirmsOnServer(groupId, group), mine?.role === 'owner');
      return {
        summary: summarize(expenses, participants, group.accountingStartDate),
        pendingCount: views.filter((v) => v.status !== 'SYNCED' && !heldIds.has(v.expense.expenseId)).length,
        waitingPayments: waiting,
        attentionCount: views.filter((v) => v.status === 'NEEDS_ATTENTION').length,
      };
    },

    // Sign-out and "delete local data" must warn when this is non-zero (spec 6.4).
    async pendingOperationCount(uid: string): Promise<number> {
      const r = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_outbox WHERE uid = ? AND ${UNSYNCED}`, [uid]);
      return r?.n ?? 0;
    },

    async listOperations(uid: string): Promise<OutboxRow[]> {
      return db.getAllAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE uid = ? ORDER BY local_sequence', [uid]);
    },

    async pendingGroupChanges(uid: string, groupId: string) {
      const rows = await db.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE uid = ? AND group_id = ? AND ${UNSYNCED}`, [uid, groupId]);
      return { pendingCount: rows.length, attentionCount: rows.filter((r) => r.state === 'NEEDS_ATTENTION').length };
    },

    async listReceiptDrafts(uid: string, expenseId: string) {
      return db.getAllAsync<{ receipt_id: string; local_uri: string }>(
        'SELECT receipt_id, local_uri FROM receipt_local WHERE uid = ? AND expense_id = ? ORDER BY created_at',
        [uid, expenseId],
      );
    },

    // "Try again" (spec 6.2). `rebase` resends the user's version against the
    // latest server revision — the "Review mine" choice after a conflict.
    async retryOperation(uid: string, clientOperationId: string, opts: { rebase?: boolean } = {}) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        const row = await txn.getFirstAsync<OutboxRow>(
          'SELECT * FROM sync_outbox WHERE uid = ? AND client_operation_id = ?',
          [uid, clientOperationId],
        );
        if (!row) throw new Error('Unknown operation');
        const now = deps.now();
        const closedApproval = row.last_error_code === 'APPROVAL_CLOSED';
        if (closedApproval) {
          // A closed request is immutable; a deliberate retry is a new proposal.
          await txn.runAsync('UPDATE sync_outbox SET client_operation_id = ?, approval_request_id = NULL WHERE local_sequence = ?', [deps.uuid(), row.local_sequence]);
        }
        await writeStatus(txn, row.local_sequence, transition(rowStatus(row), { type: 'RETRY', now }), now);
        if ((opts.rebase || closedApproval) && row.op_type !== 'create') {
          const e =
            row.entity_type === 'participant'
              ? await txn.getFirstAsync<{ server_revision: number }>(
                  'SELECT server_revision FROM participants WHERE group_id = ? AND participant_id = ?',
                  [row.group_id, row.entity_id],
                )
              : row.entity_type === 'expense' ? await getExpenseRow(txn, row.group_id, row.entity_id)
              : row.entity_type === 'recurring' ? { server_revision: await serverRecurringRevision(txn, row.group_id, row.entity_id) }
              : await txn.getFirstAsync<{ server_revision: number }>('SELECT server_revision FROM category_settings WHERE group_id = ? AND entity_type = ? AND entity_id = ?', [row.group_id, row.entity_type, row.entity_id]);
          await txn.runAsync('UPDATE sync_outbox SET expected_revision = ? WHERE local_sequence = ?', [
            e?.server_revision ?? (row.entity_type === 'categoryOverride' ? 0 : null),
            row.local_sequence,
          ]);
        }
      });
    },

    // "Use latest" (spec 6.3): after the server refused this change, the user
    // drops it and every later queued change to the same expense (they were
    // made on top of it). An explicit choice, offered only in NEEDS_ATTENTION;
    // a refused create that never reached the server disappears entirely.
    async useLatest(uid: string, clientOperationId: string) {
      await db.withExclusiveTransactionAsync(async (txn) => {
        const row = await txn.getFirstAsync<OutboxRow>(
          'SELECT * FROM sync_outbox WHERE uid = ? AND client_operation_id = ?',
          [uid, clientOperationId],
        );
        if (!row) throw new Error('Unknown operation');
        if (row.state !== 'NEEDS_ATTENTION') throw new Error('Only a refused change can be discarded');
        await txn.runAsync(
          `DELETE FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = ? AND entity_id = ?
             AND local_sequence >= ? AND ${UNSYNCED}`,
          [uid, row.group_id, row.entity_type, row.entity_id, row.local_sequence],
        );
        if (row.entity_type === 'category' || row.entity_type === 'categoryOverride') {
          await clearCategoryOverlay(txn, uid, row.group_id, row.entity_type, row.entity_id);
          return;
        }
        if (row.entity_type === 'recurring') {
          await clearRecurringOverlay(txn, uid, row.group_id, row.entity_id);
          return;
        }
        if (row.entity_type === 'participant') {
          await clearParticipantOverlay(txn, row.group_id, row.entity_id);
          return;
        }
        await txn.runAsync(
          `UPDATE expenses SET local_json = NULL, local_deleted = 0, local_uid = NULL
           WHERE group_id = ? AND expense_id = ? AND local_uid = ? AND NOT EXISTS (
             SELECT 1 FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense' AND entity_id = ? AND ${UNSYNCED}
           )`,
          [row.group_id, row.entity_id, uid, row.group_id, row.entity_id],
        );
        await txn.runAsync(
          'DELETE FROM expenses WHERE group_id = ? AND expense_id = ? AND server_json IS NULL AND local_json IS NULL',
          [row.group_id, row.entity_id],
        );
        // Photos of a discarded create; sweepReceiptFiles removes the files.
        await txn.runAsync(
          `DELETE FROM receipt_local WHERE uid = ? AND group_id = ? AND expense_id = ?
             AND NOT EXISTS (SELECT 1 FROM expenses WHERE group_id = ? AND expense_id = ?)`,
          [uid, row.group_id, row.entity_id, row.group_id, row.entity_id],
        );
      });
    },
  };
  return api;
}

export interface RecurringView {
  doc: RecurringDoc;
  due: LocalDate[]; // oldest first, at most MAX_DUE
  status: UserSyncStatus;
  reason: string | null;
  attentionOperationId: string | null;
}

export interface CategorySettingView {
  type: CategoryEntity;
  doc: CategorySettingDoc;
  status: UserSyncStatus;
  reason: string | null;
  attentionOperationId: string | null;
}

export type Repo = ReturnType<typeof createRepo>;

// What "+ Add person" sends; the server re-checks it (parseAddParticipant).
export type ParticipantInput = Omit<AddParticipantRequest, 'operationId' | 'groupId'>;
export type ParticipantPatch = Omit<UpdateParticipantRequest, 'operationId' | 'groupId' | 'expectedRevision'>;

export interface ParticipantView {
  participant: ParticipantDoc;
  status: UserSyncStatus;
  reason: string | null;
  attentionOperationId: string | null;
}

// The payer and named people must be in the group, the category active (as the Worker requires).
async function checkRecurringRefs(ex: SqlExecutor, uid: string, groupId: string, f: RecurringFields) {
  const people = new Set((await readParticipants(ex, groupId, uid)).map((p) => p.participantId));
  if (recurringPeopleProblem(f, people)) throw new Error('Choose people who are in this group.');
  if (!(await readCategories(ex, uid, groupId)).some((c) => c.categoryId === f.categoryId && !c.archived)) throw new Error('Choose an active category.');
}

async function accountingStart(ex: SqlExecutor, groupId: string) {
  const g = await ex.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', [groupId]);
  if (!g) throw new Error('Unknown group');
  return (JSON.parse(g.server_json) as GroupDoc).accountingStartDate;
}

async function writeParticipantOverlay(txn: SqlExecutor, uid: string, groupId: string, doc: ParticipantDoc) {
  await txn.runAsync(
    `INSERT INTO participant_local (uid, group_id, participant_id, local_json) VALUES (?, ?, ?, ?)
     ON CONFLICT (uid, group_id, participant_id) DO UPDATE SET local_json = excluded.local_json`,
    [uid, groupId, doc.participantId, JSON.stringify(doc)],
  );
}

// Once nothing for this person is waiting, the server copy is the truth.
export async function clearParticipantOverlay(txn: SqlExecutor, groupId: string, participantId: string) {
  await txn.runAsync(
    `DELETE FROM participant_local WHERE group_id = ? AND participant_id = ? AND NOT EXISTS (
       SELECT 1 FROM sync_outbox WHERE group_id = ? AND entity_type = 'participant' AND entity_id = ? AND state != 'SYNCED'
     )`,
    [groupId, participantId, groupId, participantId],
  );
}

async function settleApprovedOp(txn: SqlExecutor, row: OutboxRow, revision: number) {
  await txn.runAsync('DELETE FROM sync_outbox WHERE local_sequence = ?', [row.local_sequence]);
  await txn.runAsync(`UPDATE sync_outbox SET expected_revision = ? WHERE local_sequence = (
    SELECT MIN(local_sequence) FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = ? AND entity_id = ?
      AND local_sequence > ? AND state != 'SYNCED') AND expected_revision IS NULL`,
  [revision, row.uid, row.group_id, row.entity_type, row.entity_id, row.local_sequence]);
  if (row.entity_type === 'participant') return clearParticipantOverlay(txn, row.group_id, row.entity_id);
  await txn.runAsync(`UPDATE expenses SET local_json = NULL, local_deleted = 0, local_uid = NULL
    WHERE group_id = ? AND expense_id = ? AND local_uid = ? AND NOT EXISTS (
      SELECT 1 FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense' AND entity_id = ? AND state != 'SYNCED')`,
  [row.group_id, row.entity_id, row.uid, row.group_id, row.entity_id]);
}

// Called after outcomes, entity snapshots, and send responses. All three can arrive in either order.
export async function reconcileApprovals(txn: SqlExecutor, groupId: string, now: number, entityType: EntityType, entityId: string) {
  const outcomes = await txn.getAllAsync<{ doc_json: string }>(`SELECT doc_json FROM request_results
    WHERE group_id = ? AND entity_type = ? AND entity_id = ?`, [groupId, entityType, entityId]);
  for (const saved of outcomes) {
    const doc = JSON.parse(saved.doc_json) as RequestResolvedDoc;
    const type = doc.kind === 'PARTICIPANT_CHANGE' ? 'participant' : doc.kind.startsWith('EXPENSE_') ? 'expense' : null;
    if (!type || !doc.expenseId) continue;
    const rows = await txn.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE group_id = ? AND entity_type = ? AND entity_id = ?
      AND state = 'NEEDS_ATTENTION' AND last_error_code = 'APPROVAL_SENT'
      AND (approval_request_id = ? OR (approval_request_id IS NULL AND client_operation_id = ? AND uid = ?))`,
    [groupId, type, doc.expenseId, doc.requestId, doc.operationId ?? '', doc.requestedBy ?? '']);
    // Old payment builds only knew the expense ID. Retain their existing rejection cleanup.
    if (doc.kind === 'EXPENSE_CREATE' && doc.status !== 'approved' && !doc.operationId && !doc.requestedBy) {
      rows.push(...await txn.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense'
        AND entity_id = ? AND op_type = 'create' AND approval_request_id IS NULL AND state = 'NEEDS_ATTENTION' AND last_error_code = 'APPROVAL_SENT'`,
      [groupId, doc.expenseId]));
    }
    for (const row of rows) {
      const server = type === 'participant'
        ? await txn.getFirstAsync<{ server_revision: number }>('SELECT server_revision FROM participants WHERE group_id = ? AND participant_id = ?', [groupId, row.entity_id])
        : await txn.getFirstAsync<{ server_revision: number | null }>('SELECT server_revision FROM expenses WHERE group_id = ? AND expense_id = ?', [groupId, row.entity_id]);
      if (doc.status === 'approved') {
        // Wait for the corresponding entity page. Chain onto the revision actually approved, not an unrelated newer edit.
        if (doc.revision == null || (server?.server_revision ?? 0) < doc.revision) continue;
        await settleApprovedOp(txn, row, doc.revision);
      } else {
        if (row.entity_type === 'expense' && row.op_type === 'create') {
          const later = await txn.getFirstAsync(`SELECT 1 FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense'
            AND entity_id = ? AND local_sequence > ? AND state != 'SYNCED'`, [groupId, row.entity_id, row.local_sequence]);
          if (!later) {
            await settleApprovedOp(txn, row, 0);
            await txn.runAsync('DELETE FROM expenses WHERE group_id = ? AND expense_id = ? AND server_json IS NULL AND local_json IS NULL', [groupId, row.entity_id]);
            await txn.runAsync(`DELETE FROM receipt_local WHERE uid = ? AND group_id = ? AND expense_id = ?
              AND NOT EXISTS (SELECT 1 FROM expenses WHERE group_id = ? AND expense_id = ?)`, [row.uid, groupId, row.entity_id, groupId, row.entity_id]);
            continue;
          }
        }
        const reason = doc.status === 'rejected' ? 'The request was declined. Review your draft and try again, or use the latest version.'
          : 'The request is no longer active. Review your draft and try again, or use the latest version.';
        await txn.runAsync(`UPDATE sync_outbox SET last_error_code = 'APPROVAL_CLOSED', last_error_message = ?, updated_at = ? WHERE local_sequence = ?`,
          [reason, now, row.local_sequence]);
      }
    }
  }
}

export async function upsertServerParticipant(ex: SqlExecutor, groupId: string, revision: number, doc: ParticipantDoc) {
  await ex.runAsync(
    `INSERT INTO participants (group_id, participant_id, server_json, server_revision) VALUES (?, ?, ?, ?)
     ON CONFLICT (group_id, participant_id) DO UPDATE SET server_json = excluded.server_json,
       server_revision = excluded.server_revision WHERE excluded.server_revision > participants.server_revision`,
    [groupId, doc.participantId, JSON.stringify(doc), revision],
  );
}

// Every participant (inactive ones still count for old expenses), with this
// account's unconfirmed changes on top; another account's are never shown.
export async function readParticipants(ex: SqlExecutor, groupId: string, uid: string | null): Promise<ParticipantDoc[]> {
  const byId = new Map<string, ParticipantDoc>();
  const server = await ex.getAllAsync<{ server_json: string }>('SELECT server_json FROM participants WHERE group_id = ?', [groupId]);
  for (const r of server) {
    const p = JSON.parse(r.server_json) as ParticipantDoc;
    byId.set(p.participantId, p);
  }
  if (uid) {
    const local = await ex.getAllAsync<{ local_json: string }>(
      'SELECT local_json FROM participant_local WHERE uid = ? AND group_id = ?',
      [uid, groupId],
    );
    for (const r of local) {
      const p = JSON.parse(r.local_json) as ParticipantDoc;
      byId.set(p.participantId, p);
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.displayName.localeCompare(b.displayName) || a.participantId.localeCompare(b.participantId),
  );
}

export async function upsertServerExpense(ex: SqlExecutor, groupId: string, expenseId: string, revision: number, doc: unknown) {
  await ex.runAsync(
    `INSERT INTO expenses (group_id, expense_id, server_json, server_revision) VALUES (?, ?, ?, ?)
     ON CONFLICT (group_id, expense_id) DO UPDATE SET server_json = excluded.server_json,
       server_revision = excluded.server_revision
     WHERE expenses.server_revision IS NULL OR excluded.server_revision > expenses.server_revision`,
    [groupId, expenseId, JSON.stringify(doc), revision],
  );
}

export interface ReceiptLocalRow {
  receipt_id: string;
  uid: string;
  group_id: string;
  expense_id: string;
  local_uri: string;
  sha256: string | null;
  byte_size: number | null;
  state: 'PENDING' | 'UPLOADED' | 'FAILED';
  attempts: number;
  next_attempt_at: number;
  last_error_code: string | null;
  last_error_message: string | null;
  created_at: number;
  updated_at: number;
}

// After "Photo failed: " (English until T11).
export function receiptFailureMessage(code: string | null): string {
  switch (code) {
    case 'SIZE':
    case 'TYPE':
    case 'HASH':
      return "The photo didn't arrive intact. Try again, or remove it.";
    case 'EXPIRED':
      return 'The upload took too long. Try again.';
    default:
      return 'The photo could not be uploaded. Try again, or remove it.';
  }
}

// This phone's copy decides while it exists (it is what Retry would send);
// otherwise the server's metadata; no metadata yet means another phone (or
// this one, before its expense synced) has not started the upload.
function receiptView(receiptId: string, local: ReceiptLocalRow | undefined, server: ReceiptDoc | undefined): ReceiptView {
  if (server?.status === 'READY') return { receiptId, status: 'READY', onThisPhone: Boolean(local), reason: null };
  if (local) {
    return {
      receiptId,
      status: local.state === 'FAILED' ? 'FAILED' : 'WAITING',
      onThisPhone: true,
      reason: local.state === 'FAILED' ? local.last_error_message ?? local.last_error_code : null,
    };
  }
  return { receiptId, status: server?.status === 'FAILED' ? 'FAILED' : 'WAITING', onThisPhone: false, reason: null };
}

// Worst state across an entity's unsynced operations wins.
function combinedStatus(ops: readonly OutboxRow[]): { status: UserSyncStatus; reason: string | null; attentionCode?: string | null } {
  const attention = ops.find((o) => o.state === 'NEEDS_ATTENTION');
  if (attention) return { status: 'NEEDS_ATTENTION', reason: attention.last_error_message ?? attention.last_error_code, attentionCode: attention.last_error_code };
  if (ops.some((o) => o.state === 'SYNCING')) return { status: 'SYNCING', reason: null };
  if (ops.length) return { status: userStatus(ops[0].state), reason: null };
  return { status: 'SYNCED', reason: null };
}
