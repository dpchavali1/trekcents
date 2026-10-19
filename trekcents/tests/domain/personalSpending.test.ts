import type { Expense, Participant } from '../../src/domain/allocate';
import { personalSpending, type PersonalGroupInput } from '../../src/domain/personalSpending';

const person = (id: string): Participant => ({ participantId: id, displayName: id, effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE' });
const exp = (id: string, date: string, minor: number, extra: Partial<Expense> = {}): Expense =>
  ({ expenseId: id, expenseDate: date, payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: minor, ...extra }) as Expense;
const group = (over: Partial<PersonalGroupInput>): PersonalGroupInput => ({
  groupId: 'g1', name: 'Goa', currencyCode: 'INR', accountingStartDate: '2026-01-01', myParticipantId: 'a',
  participants: [person('a'), person('b')], expenses: [], ...over,
});

test('sums only my share, by month with empty months filled, by category and by group', () => {
  const r = personalSpending([group({ expenses: [
    exp('1', '2026-01-10', 1000, { categoryId: 'food' }),
    exp('2', '2026-03-05', 400, { categoryId: 'travel' }),
    exp('3', '2026-03-06', 200),
  ] })]);
  expect(r.currencies).toHaveLength(1);
  const c = r.currencies[0];
  expect(c.totalMinor).toBe(800);
  expect(c.byMonth).toEqual([{ month: '2026-01', minor: 500 }, { month: '2026-02', minor: 0 }, { month: '2026-03', minor: 300 }]);
  expect(c.byCategory).toEqual([{ categoryId: 'food', minor: 500 }, { categoryId: 'travel', minor: 200 }, { categoryId: 'other', minor: 100 }]);
  expect(c.byGroup).toEqual([{ groupId: 'g1', name: 'Goa', minor: 800 }]);
});

test('leaves out deleted expenses, repayments, unlinked groups, and never mixes currencies', () => {
  const r = personalSpending([
    group({ expenses: [exp('1', '2026-02-01', 600), exp('2', '2026-02-02', 900, { deletedAt: 1 }), exp('3', '2026-02-03', 500, { categoryId: 'settlement', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b'] })] }),
    group({ groupId: 'g2', name: 'Paris', currencyCode: 'EUR', expenses: [exp('4', '2026-02-01', 100)] }),
    group({ groupId: 'g3', name: 'Not me', myParticipantId: null, expenses: [exp('5', '2026-02-01', 5000)] }),
  ]);
  expect(r.currencies.map((c) => [c.currencyCode, c.totalMinor])).toEqual([['INR', 300], ['EUR', 50]]);
  expect(r.skipped).toEqual([]);
});

test('a group whose expenses cannot be allocated is skipped, not half counted', () => {
  const r = personalSpending([group({ name: 'Broken', expenses: [exp('1', '2026-02-01', 100), exp('2', '2026-02-02', 100, { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['ghost'] })] })]);
  expect(r.currencies).toEqual([]);
  expect(r.skipped).toEqual(['Broken']);
});

test('no groups gives nothing', () => {
  expect(personalSpending([])).toEqual({ currencies: [], skipped: [] });
});
