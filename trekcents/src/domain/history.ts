// Expense history: who added, changed, deleted or restored an expense, read from the server's audit log.
// Entries written since full snapshots carry the whole expense before/after; older ones carry only the
// revision and amount, so every field here is optional and diffs skip what one side lacks.
import { ValidationError, id, int, optional, record } from './groupCommands';
import type { ExpenseDoc } from './schema';

export const HISTORY_TYPES = ['EXPENSE_CREATED', 'EXPENSE_UPDATED', 'EXPENSE_DELETED', 'EXPENSE_RESTORED'] as const;
// Group-level events, sent only to clients that ask (`groupEvents`), so older apps never see a type they cannot render.
// `groupEvents: true` (apps before group descriptions) gets only renames; `groupEvents: 2` gets every group event.
export const GROUP_HISTORY_TYPES = ['GROUP_RENAMED', 'GROUP_DESCRIPTION_CHANGED'] as const;
export const GROUP_HISTORY_TYPES_V1 = ['GROUP_RENAMED'] as const;
export const GROUP_EVENTS_VERSION = 2 as const;
export type HistoryType = (typeof HISTORY_TYPES)[number] | (typeof GROUP_HISTORY_TYPES)[number];
export const HISTORY_LIMITS = { page: 50 } as const;

export interface HistoryEntry {
  id: number; // audit row id; newer entries have larger ids
  type: HistoryType;
  actorUid: string;
  at: number;
  expenseId: string; // for group events: the group id
  before?: Partial<ExpenseDoc> & { name?: string; description?: string | null };
  after?: Partial<ExpenseDoc> & { name?: string; description?: string | null };
}

export interface HistoryPage { entries: HistoryEntry[]; hasMore: boolean }

// One expense's history when expenseId is set, otherwise the whole group's; `beforeId` pages to older entries.
export interface GetHistoryRequest { groupId: string; expenseId?: string; beforeId?: number; limit?: number; groupEvents?: true | 2 }

export function parseGetHistory(v: unknown): GetHistoryRequest {
  const r = record(v, ['groupId', 'expenseId', 'beforeId', 'limit', 'groupEvents']);
  if (r.groupEvents !== undefined && typeof r.groupEvents !== 'boolean' && r.groupEvents !== GROUP_EVENTS_VERSION) throw new ValidationError('groupEvents');
  return {
    ...(r.groupEvents === true && { groupEvents: true as const }),
    ...(r.groupEvents === GROUP_EVENTS_VERSION && { groupEvents: GROUP_EVENTS_VERSION }),
    groupId: id(r, 'groupId'),
    expenseId: optional(r, 'expenseId', id),
    beforeId: optional(r, 'beforeId', (o, k) => int(o, k, 1, Number.MAX_SAFE_INTEGER)),
    limit: optional(r, 'limit', (o, k) => int(o, k, 1, HISTORY_LIMITS.page)),
  };
}

export type ChangedField = 'description' | 'amount' | 'payer' | 'date' | 'category' | 'split' | 'photo';
export interface FieldChange<K extends keyof ExpenseDoc = keyof ExpenseDoc> { field: ChangedField; key: K; before: unknown; after: unknown }

const sameList = (a: unknown, b: unknown) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

// What an edit changed, in the order a person reads an expense. A side missing a field (old audit rows) is not a change.
export function diffExpense(before: Partial<ExpenseDoc> | undefined, after: Partial<ExpenseDoc> | undefined): FieldChange[] {
  if (!before || !after) return [];
  const out: FieldChange[] = [];
  const has = (k: keyof ExpenseDoc) => k in before && k in after;
  const add = (field: ChangedField, key: keyof ExpenseDoc) => out.push({ field, key, before: before[key], after: after[key] });
  if (has('description') && before.description !== after.description) add('description', 'description');
  if (has('convertedGroupAmountMinor') && (before.convertedGroupAmountMinor !== after.convertedGroupAmountMinor
    || before.originalAmountMinor !== after.originalAmountMinor || before.originalCurrencyCode !== after.originalCurrencyCode)) {
    add('amount', 'convertedGroupAmountMinor');
  }
  if (has('payerParticipantId') && (before.payerParticipantId !== after.payerParticipantId
    || !sameList(before.payerContributions, after.payerContributions))) {
    add('payer', 'payerParticipantId');
  }
  if (has('expenseDate') && before.expenseDate !== after.expenseDate) add('date', 'expenseDate');
  if (has('categoryId') && before.categoryId !== after.categoryId) add('category', 'categoryId');
  if (has('splitMode') && (before.splitMode !== after.splitMode || !sameList(before.explicitParticipantIds, after.explicitParticipantIds)
    || !sameList(before.splitShares, after.splitShares))) {
    add('split', 'explicitParticipantIds');
  }
  // Snapshots omit receiptId when there is none, so compare only full snapshots (they always carry splitMode).
  if (has('splitMode') && (before.receiptId ?? null) !== (after.receiptId ?? null)) add('photo', 'receiptId');
  return out;
}

// Changed since it was added (by anyone, including a category archive): the card says so.
export const isEdited = (e: Pick<ExpenseDoc, 'revision'>) => e.revision > 1;
