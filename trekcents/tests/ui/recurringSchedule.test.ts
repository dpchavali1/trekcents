jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import { isRule } from '../../src/domain/recurrence';
import { scheduleLabel, templateFromEntry, templateSummary } from '../../src/features/recurring/recurringModel';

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
