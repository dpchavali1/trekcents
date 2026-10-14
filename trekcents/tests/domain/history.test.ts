// What an edit changed (src/domain/history.ts), including the amount-only entries written before full snapshots.
import { diffExpense, isEdited, parseGetHistory } from '../../src/domain/history';
import type { ExpenseDoc } from '../../src/domain/schema';

const base: Partial<ExpenseDoc> = {
  description: 'Lunch', convertedGroupAmountMinor: 100, originalAmountMinor: 100, originalCurrencyCode: 'INR', payerParticipantId: 'a',
  expenseDate: '2026-11-02', categoryId: 'food', splitMode: 'AUTO_ELIGIBLE', revision: 1,
};

describe('diffExpense', () => {
  test('lists each changed field once, in reading order', () => {
    const after = { ...base, description: 'Taxi', expenseDate: '2026-11-03', categoryId: 'travel', splitMode: 'EXPLICIT_EQUAL' as const,
      explicitParticipantIds: ['a', 'b'], receiptId: 'r1', revision: 2 };
    expect(diffExpense(base, after).map((c) => c.field)).toEqual(['description', 'date', 'category', 'split', 'photo']);
  });

  test('changed shares are a split change, even with the same mode', () => {
    const exact = { ...base, splitMode: 'EXACT' as const, splitShares: [{ participantId: 'a', value: 100 }] };
    expect(diffExpense(exact, { ...exact, splitShares: [{ participantId: 'a', value: 40 }, { participantId: 'b', value: 60 }] }).map((c) => c.field)).toEqual(['split']);
    expect(diffExpense(exact, { ...exact })).toEqual([]);
  });

  test('an amount entered in another currency counts even when the converted total is the same', () => {
    expect(diffExpense(base, { ...base, originalCurrencyCode: 'USD', originalAmountMinor: 1 }).map((c) => c.field)).toEqual(['amount']);
  });

  test('old amount-only entries still show an amount change, and nothing they lack', () => {
    expect(diffExpense({ revision: 1, convertedGroupAmountMinor: 100 }, { revision: 2, convertedGroupAmountMinor: 250 }))
      .toEqual([{ field: 'amount', key: 'convertedGroupAmountMinor', before: 100, after: 250 }]);
    expect(diffExpense({ revision: 1, convertedGroupAmountMinor: 100 }, { revision: 2, convertedGroupAmountMinor: 100 })).toEqual([]);
    expect(diffExpense(undefined, base)).toEqual([]);
  });

  test('isEdited and request parsing', () => {
    expect(isEdited({ revision: 1 })).toBe(false);
    expect(isEdited({ revision: 2 })).toBe(true);
    expect(parseGetHistory({ groupId: 'g1', limit: 10 })).toEqual({ groupId: 'g1', expenseId: undefined, beforeId: undefined, limit: 10 });
    expect(() => parseGetHistory({ groupId: 'g1', limit: 0 })).toThrow();
  });
});
