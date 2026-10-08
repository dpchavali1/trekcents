// Local repository: the only way the UI reads or changes group data (spec 6.1).
// Every user-visible change and its outbox row commit in one exclusive
// transaction, so "Saved on this phone" is only shown once both are durable.
import type { Expense, Participant } from '../domain/allocate';
import type { ExpenseDoc, GroupDoc, ParticipantDoc } from '../domain/schema';
import { summarize, type GroupSummary } from '../domain/settle';
import { newOpStatus, transition, userStatus, type OpState, type OpStatus, type UserSyncStatus } from './outbox';
import type { DataDeps, SqlDb, SqlExecutor } from './sql';

// What the phone knows about an expense before the server stamps it.
export type ExpenseInput = Omit<
  ExpenseDoc,
  'revision' | 'updatedAt' | 'updatedByUid' | 'createdAt' | 'createdByUid' | 'clientOperationId' | 'schemaVersion'
>;

export type EntityType = 'expense' | 'participant';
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
  serverRevision: number | null;
}

export interface GroupDashboard {
  summary: GroupSummary;
  // Expenses whose local change the server has not confirmed (AT-044).
  pendingCount: number;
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
  async function expectedRevisionFor(txn: SqlExecutor, groupId: string, type: EntityType, id: string, serverRevision: number | null) {
    const pending = await txn.getFirstAsync<{ n: number }>(
      `SELECT COUNT(*) AS n FROM sync_outbox WHERE group_id = ? AND entity_type = ? AND entity_id = ? AND ${UNSYNCED}`,
      [groupId, type, id],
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
      receipt?: { receiptId: string; localUri: string },
    ): Promise<SaveResult> {
      checkExpense(expense);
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
        // The caller copies the photo into app storage first (T08); a
        // transient picker URI would not survive a relaunch (spec 6.4).
        if (receipt) {
          await txn.runAsync(
            `INSERT INTO receipt_local (receipt_id, uid, group_id, expense_id, local_uri, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
            [receipt.receiptId, uid, expense.groupId, expense.expenseId, receipt.localUri, now],
          );
        }
        return true;
      });
    },

    async updateExpense(uid: string, expense: ExpenseInput, clientOperationId: string): Promise<SaveResult> {
      checkExpense(expense);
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
        const expected = await expectedRevisionFor(txn, op.groupId, 'expense', op.entityId, row.server_revision);
        if (!(await insertOp(txn, op, hash, expected, now))) return false;
        await txn.runAsync(
          'UPDATE expenses SET local_json = ?, local_uid = ? WHERE group_id = ? AND expense_id = ?',
          [JSON.stringify(expense), uid, expense.groupId, expense.expenseId],
        );
        return true;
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
        const expected = await expectedRevisionFor(txn, groupId, 'expense', expenseId, row.server_revision);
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
      await db.runAsync(
        `INSERT INTO participants (group_id, participant_id, server_json, server_revision) VALUES (?, ?, ?, ?)
         ON CONFLICT (group_id, participant_id) DO UPDATE SET server_json = excluded.server_json,
           server_revision = excluded.server_revision WHERE excluded.server_revision > participants.server_revision`,
        [groupId, doc.participantId, JSON.stringify(doc), doc.revision],
      );
    },

    async upsertServerExpense(doc: ExpenseDoc) {
      await upsertServerExpense(db, doc.groupId, doc.expenseId, doc.revision, doc);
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

      const views: ExpenseView[] = [];
      for (const r of rows) {
        // Another account's unsynced overlay is never shown (spec 6.2).
        const mine = r.local_json !== null && r.local_uid === uid;
        const json = mine ? r.local_json : r.server_json;
        if (!json) continue;
        const expense = JSON.parse(json) as ExpenseInput & { deletedAt?: unknown };
        const { status, reason } = combinedStatus(opsByEntity.get(r.expense_id) ?? []);
        views.push({
          expense,
          deleted: mine ? r.local_deleted === 1 : Boolean(expense.deletedAt),
          status,
          reason,
          serverRevision: r.server_revision,
        });
      }
      return views.sort((a, b) =>
        a.expense.expenseDate === b.expense.expenseDate
          ? a.expense.expenseId.localeCompare(b.expense.expenseId)
          : a.expense.expenseDate.localeCompare(b.expense.expenseDate),
      );
    },

    // Totals include pending local changes; the counts drive the badge (AT-044).
    async groupDashboard(uid: string, groupId: string): Promise<GroupDashboard> {
      const g = await db.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', [groupId]);
      if (!g) throw new Error('Unknown group');
      const group = JSON.parse(g.server_json) as GroupDoc;
      const participants = (
        await db.getAllAsync<{ server_json: string }>('SELECT server_json FROM participants WHERE group_id = ?', [groupId])
      ).map((p) => JSON.parse(p.server_json) as Participant);
      const views = await api.listExpenses(uid, groupId);
      const live: Expense[] = views.filter((v) => !v.deleted).map((v) => v.expense);
      return {
        summary: summarize(live, participants, group.accountingStartDate),
        pendingCount: views.filter((v) => v.status !== 'SYNCED').length,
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
        await writeStatus(txn, row.local_sequence, transition(rowStatus(row), { type: 'RETRY', now }), now);
        if (opts.rebase && row.op_type !== 'create') {
          const e = await getExpenseRow(txn, row.group_id, row.entity_id);
          await txn.runAsync('UPDATE sync_outbox SET expected_revision = ? WHERE local_sequence = ?', [
            e?.server_revision ?? null,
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
        if (row.entity_type !== 'expense') return;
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
        // Drafts of a discarded create; the files themselves are T08's to clean up.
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

export type Repo = ReturnType<typeof createRepo>;

export async function upsertServerExpense(ex: SqlExecutor, groupId: string, expenseId: string, revision: number, doc: unknown) {
  await ex.runAsync(
    `INSERT INTO expenses (group_id, expense_id, server_json, server_revision) VALUES (?, ?, ?, ?)
     ON CONFLICT (group_id, expense_id) DO UPDATE SET server_json = excluded.server_json,
       server_revision = excluded.server_revision
     WHERE expenses.server_revision IS NULL OR excluded.server_revision > expenses.server_revision`,
    [groupId, expenseId, JSON.stringify(doc), revision],
  );
}

// Worst state across an entity's unsynced operations wins.
function combinedStatus(ops: readonly OutboxRow[]): { status: UserSyncStatus; reason: string | null } {
  const attention = ops.find((o) => o.state === 'NEEDS_ATTENTION');
  if (attention) return { status: 'NEEDS_ATTENTION', reason: attention.last_error_message ?? attention.last_error_code };
  if (ops.some((o) => o.state === 'SYNCING')) return { status: 'SYNCING', reason: null };
  if (ops.length) return { status: userStatus(ops[0].state), reason: null };
  return { status: 'SYNCED', reason: null };
}
