// "Repeat monthly" from an existing expense: the details a new recurring expense starts with, dated a month after the
// expense so the one already entered is not due again. Null for repayments and shapes a template cannot hold
// (several payers, unequal splits).
import { nextAfter } from './recurrence';
import { isSettlement } from './settle';

export interface RecurringSeed {
  description: string;
  originalAmountMinor: number;
  originalCurrencyCode: string;
  payerParticipantId: string;
  splitMode: 'AUTO_ELIGIBLE' | 'EXPLICIT_EQUAL';
  explicitParticipantIds?: string[];
  categoryId: string;
  startDate: string;
}

export function recurringSeedOf(e: {
  description?: string; originalAmountMinor: number; originalCurrencyCode: string; payerParticipantId: string; splitMode: string;
  explicitParticipantIds?: readonly string[]; categoryId: string; expenseDate: string; payerContributions?: readonly unknown[] | null;
}): RecurringSeed | null {
  if (isSettlement(e) || (e.splitMode !== 'AUTO_ELIGIBLE' && e.splitMode !== 'EXPLICIT_EQUAL') || e.payerContributions?.length) return null;
  const startDate = nextAfter({ frequency: 'MONTHLY', interval: 1, startDate: e.expenseDate, endDate: null }, e.expenseDate);
  if (!startDate) return null;
  return {
    description: e.description ?? '', originalAmountMinor: e.originalAmountMinor, originalCurrencyCode: e.originalCurrencyCode,
    payerParticipantId: e.payerParticipantId, splitMode: e.splitMode,
    ...(e.splitMode === 'EXPLICIT_EQUAL' && { explicitParticipantIds: [...(e.explicitParticipantIds ?? [])] }),
    categoryId: e.categoryId, startDate,
  };
}
