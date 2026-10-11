// A repayment ("Mark as paid") is an ordinary expense in the settlement category: the person who handed money over
// is the payer, the person who received it is the only one in the split (see settle.ts). The fields every client sends.
import { SETTLEMENT_CATEGORY } from './categories';
import { currencyExponent } from './currencies';
import type { LocalDate } from './dates';

export function repaymentFields(r: {
  from: string; to: string; amountMinor: number; currencyCode: string; date: LocalDate; note: string; now: number;
}) {
  return {
    description: r.note,
    expenseDate: r.date,
    payerParticipantId: r.from,
    splitMode: 'EXPLICIT_EQUAL' as const,
    explicitParticipantIds: [r.to],
    originalCurrencyCode: r.currencyCode,
    originalAmountMinor: r.amountMinor,
    originalCurrencyExponent: currencyExponent(r.currencyCode),
    rateToGroupCurrency: '1',
    rateSource: 'SAME_CURRENCY' as const,
    rateEnteredAt: r.now,
    convertedGroupAmountMinor: r.amountMinor,
    categoryId: SETTLEMENT_CATEGORY,
    categorySource: 'USER' as const,
  };
}
