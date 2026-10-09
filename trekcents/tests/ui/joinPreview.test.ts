import { joinPreview } from '../../src/features/groups/joinPreview';
import type { Expense, Participant } from '../../src/domain/allocate';
import { summarize } from '../../src/domain/settle';
const start = '2026-10-01';
const people: Participant[] = ['a', 'b', 'c', 'd'].map((id) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: id === 'd' ? '2026-10-04' : start, joiningPolicy: 'PROSPECTIVE' }));
const expenses: Expense[] = [[1, 300000], [3, 150000], [4, 200000], [5, 200000]].map(([day, amount], i) => ({ expenseId: `e${i}`, expenseDate: `2026-10-0${day}`, payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: amount }));
test('AT-003/006: fixture shares and retroactive preview preserve explicit splits', () => {
  expect(people.map((p) => summarize(expenses, people, start).people.get(p.participantId)?.shareMinor)).toEqual([250000, 250000, 250000, 100000]);
  const after = people.map((p) => p.participantId === 'd' ? { ...p, joiningPolicy: 'RETROACTIVE' as const } : p);
  expect(joinPreview(expenses, people, after, start)).toEqual({ expensesAffected: 2, changes: [...['a', 'b', 'c'].map((id) => ({ participantId: id, name: id.toUpperCase(), beforeMinor: 250000, afterMinor: 212500 })), { participantId: 'd', name: 'D', beforeMinor: 100000, afterMinor: 212500 }] });
  expect(joinPreview([{ ...expenses[0], splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] }], people, after, start)).toEqual({ expensesAffected: 0, changes: [] });
});
test('AT-008: another joining date affects same-day and later costs only', () => {
  const e: Participant = { participantId: 'e', displayName: 'E', effectiveFromDate: '2026-10-05', joiningPolicy: 'PROSPECTIVE' };
  expect(joinPreview(expenses, people, [...people, e], start)?.expensesAffected).toBe(1);
  expect(joinPreview(expenses.map((x) => ({ ...x, deletedAt: 1 })), people, [...people, e], start)).toEqual({ expensesAffected: 0, changes: [] });
});
