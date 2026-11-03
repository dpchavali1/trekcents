import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { buildGroupReport, type GroupReport, type ReportExpense } from '../../src/domain/report';
import { summarize } from '../../src/domain/settle';
import { day, expense, lateJoin, person, START } from './fixtures';

const people = [person('a'), person('b'), person('c')];
const byPerson = (r: GroupReport) => Object.fromEntries(r.people.map((p) => [p.participantId, p]));
const split = (r: GroupReport, id: string) => r.expenses.find((e) => e.expenseId === id)!;

// The report must agree with summarize on every number it shares with it.
function checkAgainstSummary(expenses: ReportExpense[], participants = people) {
  const r = buildGroupReport(expenses, participants, START);
  const s = summarize(expenses, participants, START);
  expect(r.totalMinor).toBe(s.totalMinor);
  for (const p of r.people) {
    const t = s.people.get(p.participantId)!;
    expect([p.paidMinor, p.shareMinor, p.balanceMinor]).toEqual([t.paidMinor, t.shareMinor, t.balanceMinor]);
    expect(p.paid.reduce((n, x) => n + x.minor, 0)).toBe(p.paidMinor);
    expect(p.shares.reduce((n, x) => n + x.minor, 0)).toBe(p.shareMinor);
  }
  for (const e of r.expenses) expect(e.shares.reduce((n, x) => n + x.minor, 0)).toBe(e.amountMinor);
  expect(r.byCategory.reduce((n, b) => n + b.minor, 0)).toBe(r.totalMinor);
  expect(r.byDay.reduce((n, b) => n + b.minor, 0)).toBe(r.totalMinor);
  expect(r.equalCount + r.callouts.length).toBe(r.expenseCount);
  return r;
}

test('equal splits among everyone: no callouts, people sorted most-owing first', () => {
  const dinner: ReportExpense = { ...expense(day(1), 9000, 'a', { categoryId: 'food' }), description: ' Dinner ' };
  const cab = expense(day(2), 3000, 'b', { categoryId: 'travel' });
  const r = checkAgainstSummary([dinner, cab]);
  expect(r.callouts).toEqual([]);
  expect(r.equalCount).toBe(2);
  expect(r.people.map((p) => [p.participantId, p.balanceMinor, p.final])).toEqual([
    ['c', -4000, 'pay'],
    ['b', -1000, 'pay'],
    ['a', 5000, 'get'],
  ]);
  expect(r.transfers).toEqual([
    { fromParticipantId: 'c', toParticipantId: 'a', amountMinor: 4000 },
    { fromParticipantId: 'b', toParticipantId: 'a', amountMinor: 1000 },
  ]);
  expect(split(r, dinner.expenseId).description).toBe('Dinner');
  expect(r.expenses.map((e) => e.expenseId)).toEqual([cab.expenseId, dinner.expenseId]); // newest first
  expect(r.highestSpender).toEqual({ participantId: 'a', paidMinor: 9000, fraction: 0.75 });
  expect(r.nonPayers).toEqual(['c']);
  expect(r.byCategory.map((b) => [b.key, b.minor, b.fraction, b.expenseIds])).toEqual([
    ['food', 9000, 0.75, [dinner.expenseId]],
    ['travel', 3000, 0.25, [cab.expenseId]],
  ]);
  expect(r.byDay.map((b) => b.key)).toEqual([day(1), day(2)]);
});

test('partial split names who shared it and who was not charged', () => {
  const drinks = expense(day(1), 4000, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] });
  const hotel = expense(day(1), 30000, 'c');
  const r = checkAgainstSummary([drinks, hotel]);
  const s = split(r, drinks.expenseId);
  expect(s.shares).toEqual([{ participantId: 'a', minor: 2000 }, { participantId: 'b', minor: 2000 }]);
  expect(s.notCharged).toEqual(['c']);
  expect(s.unequal).toBe(false);
  expect(r.callouts.map((c) => c.expenseId)).toEqual([drinks.expenseId]);
  expect(r.equalCount).toBe(1);
  expect(byPerson(r).c.shares).toEqual([{ expenseId: hotel.expenseId, minor: 10000 }]);
});

test('non-equal split modes are callouts even when everyone is in', () => {
  const pct = expense(day(1), 10000, 'a', {
    splitMode: 'PERCENT',
    splitShares: [{ participantId: 'a', value: '50' }, { participantId: 'b', value: '25' }, { participantId: 'c', value: '25' }],
  });
  const weighted = expense(day(2), 6000, 'b', {
    splitMode: 'WEIGHTED',
    splitShares: [{ participantId: 'a', value: 2 }, { participantId: 'b', value: 1 }, { participantId: 'c', value: 0 }],
  });
  const r = checkAgainstSummary([pct, weighted]);
  expect(split(r, pct.expenseId)).toMatchObject({ unequal: true, notCharged: [], special: true });
  expect(split(r, weighted.expenseId).shares).toEqual([{ participantId: 'a', minor: 4000 }, { participantId: 'b', minor: 2000 }]);
  expect(split(r, weighted.expenseId).notCharged).toEqual(['c']); // a zero weight is not charged
  expect(r.callouts.map((c) => c.expenseId)).toEqual([pct.expenseId, weighted.expenseId]); // largest first
});

test('a one-unit rounding remainder is still an equal split', () => {
  const r = checkAgainstSummary([expense(day(1), 100, 'a')]);
  expect(r.expenses[0].shares.map((s) => s.minor)).toEqual([34, 33, 33]);
  expect(r.callouts).toEqual([]);
});

test('late joiner left out of earlier automatic splits is not a callout', () => {
  const { participants, expenses } = lateJoin();
  const r = checkAgainstSummary(expenses, participants);
  expect(r.callouts).toEqual([]);
  expect(r.expenses.every((e) => e.notCharged.length === 0)).toBe(true);
});

test('repayments settle a member without counting as spending', () => {
  const dinner = expense(day(1), 6000, 'a');
  const repay = expense(day(2), 2000, 'b', {
    categoryId: SETTLEMENT_CATEGORY, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'],
  });
  const r = checkAgainstSummary([dinner, repay]);
  expect(r.expenseCount).toBe(1);
  expect(r.totalMinor).toBe(6000);
  expect(byPerson(r).b).toMatchObject({ balanceMinor: 0, settledMinor: 2000, final: 'settled', paid: [] });
  expect(r.transfers).toEqual([{ fromParticipantId: 'c', toParticipantId: 'a', amountMinor: 2000 }]);
  expect(r.byCategory.map((b) => b.key)).toEqual(['other']);
  expect(r.nonPayers).toEqual(['b', 'c']);
});

test('multi-payer expense lists each contributor under their own name', () => {
  const e = expense(day(1), 9000, 'a', {
    originalAmountMinor: 9000,
    payerContributions: [{ participantId: 'a', amountMinor: 6000 }, { participantId: 'b', amountMinor: 3000 }],
  });
  const r = checkAgainstSummary([e]);
  expect(split(r, e.expenseId).payers).toEqual([{ participantId: 'a', minor: 6000 }, { participantId: 'b', minor: 3000 }]);
  expect(byPerson(r).b.paid).toEqual([{ expenseId: e.expenseId, minor: 3000 }]);
  expect(byPerson(r).b.final).toBe('settled');
});

test('foreign-currency expenses use the converted group amount, like summarize', () => {
  const e = expense(day(1), 8400, 'a', {
    originalAmountMinor: 100,
    splitMode: 'EXACT',
    splitShares: [{ participantId: 'a', value: 25 }, { participantId: 'b', value: 75 }],
  });
  const r = checkAgainstSummary([e]);
  expect(split(r, e.expenseId)).toMatchObject({ amountMinor: 8400, notCharged: ['c'], unequal: true });
  expect(split(r, e.expenseId).shares).toEqual([{ participantId: 'a', minor: 2100 }, { participantId: 'b', minor: 6300 }]);
});

test('deleted expenses are ignored; an empty group has no highest spender', () => {
  const r = checkAgainstSummary([expense(day(1), 5000, 'a', { deletedAt: 1 })]);
  expect(r).toMatchObject({ totalMinor: 0, expenseCount: 0, highestSpender: null, nonPayers: [], byCategory: [], byDay: [] });
  expect(r.people.every((p) => p.final === 'settled')).toBe(true);
});
