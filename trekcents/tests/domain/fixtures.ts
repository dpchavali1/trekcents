import type { Expense, JoiningPolicy, Participant } from '../../src/domain/allocate';

export const person = (
  participantId: string,
  effectiveFromDate = '2026-10-01',
  joiningPolicy: JoiningPolicy = 'PROSPECTIVE',
): Participant => ({ participantId, displayName: participantId.toUpperCase(), effectiveFromDate, joiningPolicy });

let seq = 0;
export const expense = (
  expenseDate: string,
  convertedGroupAmountMinor: number,
  payerParticipantId: string,
  more: Partial<Expense> = {},
): Expense => ({
  expenseId: 'e' + String(++seq).padStart(4, '0'),
  expenseDate,
  payerParticipantId,
  splitMode: 'AUTO_ELIGIBLE',
  convertedGroupAmountMinor,
  ...more,
});

// Spec 5.3: INR group, A/B/C from Day 1, D joins Day 4 prospectively.
export const START = '2026-10-01';
export const day = (n: number) => '2026-10-' + String(n).padStart(2, '0');
export const lateJoin = () => {
  const participants = [person('a', day(1)), person('b', day(1)), person('c', day(1)), person('d', day(4))];
  const expenses = [
    expense(day(1), 300000, 'a', { categoryId: 'stay' }),
    expense(day(3), 150000, 'b', { categoryId: 'food' }),
    expense(day(4), 200000, 'c', { categoryId: 'travel' }),
    expense(day(5), 200000, 'd', { categoryId: 'food' }),
  ];
  return { participants, expenses };
};
