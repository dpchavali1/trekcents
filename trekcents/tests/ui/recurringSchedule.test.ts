jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import { isRule } from '../../src/domain/recurrence';
import { scheduleLabel, seedFromExpense, templateFromEntry, templateSummary } from '../../src/features/recurring/recurringModel';

const e = { description: 'Rent', originalAmountMinor: 100, originalCurrencyCode: 'INR', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', categoryId: 'other', expenseDate: '2026-02-10' } as never;

test('a last-day template starts on the month end of the chosen date and is a valid rule', () => {
  const t = templateFromEntry(e, { frequency: 'MONTHLY_LAST_DAY', interval: 1 }, 'r1')!;
  expect(t.startDate).toBe('2026-02-28');
  expect(isRule(t)).toBe(true);
  expect(templateSummary(t, '2026-03-01')).toContain('2026');
});

test('labels for every N days and last day', () => {
  expect(scheduleLabel({ frequency: 'DAILY', interval: 1 })).toBe('Every day');
  expect(scheduleLabel({ frequency: 'DAILY', interval: 10 })).toBe('Every 10 days');
  expect(scheduleLabel({ frequency: 'MONTHLY_LAST_DAY', interval: 2 })).toBe('Last day of every 2 months');
});

test('a rule this build does not know shows no dates (fail closed)', () => {
  const t = { ...templateFromEntry(e, { frequency: 'MONTHLY', interval: 1 }, 'r1')!, frequency: 'FORTNIGHTLY' as never };
  expect(templateSummary(t, '2026-03-01')).toMatch(/newer version/);
});

// "Repeat this expense": starts the template editor at the next monthly date, and refuses shapes a template cannot hold.
const ctx = { groupId: 'g', currencyCode: 'INR', accountingStartDate: '2026-01-01', participants: [{ participantId: 'a', displayName: 'A', effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true }], categories: [] } as never;
const full = (extra: object = {}) => ({ ...(e as object), expenseId: 'x', groupId: 'g', rateToGroupCurrency: '1', convertedGroupAmountMinor: 100, ...extra }) as never;

test('seedFromExpense starts a month after the expense and keeps its details', () => {
  const s = seedFromExpense(full(), ctx)!;
  expect(s.expenseDate).toBe('2026-03-10');
  expect(s.description).toBe('Rent');
  expect(s.receiptId ?? null).toBeNull();
});

test('seedFromExpense skips repayments, several payers and unequal splits', () => {
  expect(seedFromExpense(full({ categoryId: 'settlement' }), ctx)).toBeNull();
  expect(seedFromExpense(full({ payerContributions: [{ participantId: 'a', amountMinor: 50 }] }), ctx)).toBeNull();
  expect(seedFromExpense(full({ splitMode: 'EXACT' }), ctx)).toBeNull();
});
