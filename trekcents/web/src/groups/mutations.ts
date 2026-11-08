import { isShareMode } from '../../../src/domain/allocate';
import { EXPENSE_FIELDS } from '../../../src/domain/expenseCommands';
import type { ExpenseInput } from '../../../src/data/repo';
import type { RecurringFields } from '../../../src/domain/recurringCommands';
import { call } from '../auth/api';

// Same request bodies as the mobile transport (`expenseRequest`): contract fields only, so a doc read from the
// feed can be passed straight in without leaking revision/createdAt, which the server rejects as unknown.
export function fields(e: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const k of EXPENSE_FIELDS) {
    if (e[k] === undefined) continue;
    if (k === 'explicitParticipantIds' && e.splitMode !== 'EXPLICIT_EQUAL') continue;
    if (k === 'splitShares' && !isShareMode(String(e.splitMode))) continue;
    if (k === 'payerContributions' && e[k] === null) continue;
    out[k] = e[k];
  }
  return out;
}

export const createExpense = (operationId: string, groupId: string, expense: ExpenseInput, signal?: AbortSignal) =>
  call('v2CreateExpense', { operationId, groupId, expense: fields(expense) }, signal);
export const updateExpense = (operationId: string, groupId: string, expectedRevision: number, expense: ExpenseInput) =>
  call('v2UpdateExpense', { operationId, groupId, expectedRevision, expense: fields(expense) });
export const deleteExpense = (operationId: string, groupId: string, expenseId: string, expectedRevision: number) =>
  call('v2DeleteExpense', { operationId, groupId, expenseId, expectedRevision });
export const restoreExpense = (operationId: string, groupId: string, expenseId: string, expectedRevision: number) =>
  call('v2RestoreExpense', { operationId, groupId, expenseId, expectedRevision });

// Recurring templates (recurringExpenses): the whole template again for a create, edit, Skip or Stop; `archive` for Remove.
export const createRecurring = (operationId: string, groupId: string, recurring: RecurringFields) =>
  call('v2CreateRecurring', { operationId, groupId, recurring });
export const updateRecurring = (operationId: string, groupId: string, recurringId: string, expectedRevision: number, change: { recurring: RecurringFields } | { archive: true }) =>
  call('v2UpdateRecurring', { operationId, groupId, recurringId, expectedRevision, ...change });
