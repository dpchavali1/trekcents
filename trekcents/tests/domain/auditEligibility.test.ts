// AUDIT regression (uncommitted): eligibility clamping must be the same for explicit splits as for payers/auto splits.
import type { Participant } from '../../src/domain/allocate';
import { checkExpenseInGroup, parseExpenseFields } from '../../src/domain/expenseCommands';
import { FREQUENCIES, isOccurrence, nextAfter, occurrenceAt, type RecurrenceRule } from '../../src/domain/recurrence';

const base = {
  expenseId: 'e1', description: 'Dinner', expenseDate: '2026-11-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL',
  explicitParticipantIds: ['pA', 'pL'], originalCurrencyCode: 'INR', originalAmountMinor: 120000, originalCurrencyExponent: 2,
  rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 0, convertedGroupAmountMinor: 120000, categoryId: 'food', categorySource: 'AUTO',
};
const group = { groupCurrencyCode: 'INR', accountingStartDate: '2026-11-01' };
// pL stopped sharing on the start date itself (removed the day the group began, no expenses yet).
const people: Participant[] = [
  { participantId: 'pA', displayName: 'A', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'pL', displayName: 'L', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE', leftDate: '2026-11-01' },
];
const check = (more: Record<string, unknown>) => checkExpenseInGroup(parseExpenseFields({ ...base, ...more }), group, people);

test('a pre-start date is treated as the start date for who has left, in explicit splits too', () => {
  const onStart = check({});
  expect(onStart).toEqual({ code: 'INVALID_ARGUMENT', field: 'explicitParticipantIds' }); // sanity: refused on the start date
  expect(check({ expenseDate: '2026-10-25' })).toEqual(onStart); // fails today: accepted (expenseCommands.ts:230 uses expenseDate, not eligibilityDate)
});

test('recurrence sweep: isOccurrence/nextAfter agree with occurrenceAt for every frequency, month-end and Feb 29 starts', () => {
  const starts = ['2024-02-29', '2026-01-31', '2026-03-31', '2026-08-30', '2028-02-29', '2026-12-31'];
  for (const startDate of starts) for (const frequency of FREQUENCIES) for (const interval of [1, 2, 3, 5]) {
    if (frequency === 'MONTHLY_LAST_DAY' && !['2024-02-29', '2026-01-31', '2026-03-31', '2028-02-29', '2026-12-31'].includes(startDate)) continue;
    const rule = { frequency, interval, startDate } as RecurrenceRule;
    let prev = occurrenceAt(rule, 0);
    for (let n = 1; n < 40; n++) {
      const d = occurrenceAt(rule, n);
      expect(isOccurrence(rule, d)).toBe(true);
      expect(nextAfter(rule, prev)).toBe(d);
      prev = d;
    }
  }
});
