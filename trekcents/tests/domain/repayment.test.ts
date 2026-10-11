import { checkExpenseInGroup, parseExpenseFields } from '../../src/domain/expenseCommands';
import { repaymentFields } from '../../src/domain/repayment';

const people = [
  { participantId: 'a', displayName: 'A', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE' as const },
  { participantId: 'b', displayName: 'B', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE' as const },
];

test('the fields pass the same parser and group check the server runs', () => {
  const f = repaymentFields({ from: 'b', to: 'a', amountMinor: 2500, currencyCode: 'INR', date: '2026-11-03', note: 'Repayment', now: 1 });
  const parsed = parseExpenseFields({ expenseId: 'r1', ...f });
  expect(parsed).toMatchObject({ payerParticipantId: 'b', explicitParticipantIds: ['a'], categoryId: 'settlement', convertedGroupAmountMinor: 2500 });
  expect(checkExpenseInGroup(parsed, { groupCurrencyCode: 'INR', accountingStartDate: '2026-11-01' }, people)).toBeNull();
});

test('uses the currency exponent for the amount', () => {
  expect(repaymentFields({ from: 'b', to: 'a', amountMinor: 5, currencyCode: 'JPY', date: '2026-11-03', note: 'x', now: 1 }).originalCurrencyExponent).toBe(0);
});
