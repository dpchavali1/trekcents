import { buildInsights, type InsightExpense } from '../../src/domain/insights';

let n = 0;
const ex = (description: string, minor: number, expenseDate = '2026-03-01', extra: Partial<InsightExpense> = {}): InsightExpense =>
  ({ expenseId: `e${++n}`, description, expenseDate, convertedGroupAmountMinor: minor, ...extra });

test('nothing to show for an empty group', () => {
  expect(buildInsights([], 3)).toEqual({ topMerchants: [], largest: [], dayCount: 0, perDayMinor: 0, perPersonMinor: 0, priciestDay: null });
});

test('places spent at more than once are grouped by merchant name, biggest first', () => {
  const i = buildInsights([
    ex('Swiggy', 300), ex('SWIGGY #4411 BANGALORE', 200), ex('Zomato', 100), ex('zomato', 100),
    ex('Taxi', 5000), // once only: shows under largest, not here
    ex('', 50), ex('   ', 50),
  ], 2);
  expect(i.topMerchants).toEqual([
    { key: 'swiggy', label: 'Swiggy', minor: 500, count: 2 },
    { key: 'zomato', label: 'Zomato', minor: 200, count: 2 },
  ]);
});

test('largest keeps the top five, newest first on a tie', () => {
  const i = buildInsights([ex('a', 10), ex('b', 70), ex('c', 30, '2026-03-01'), ex('d', 30, '2026-03-04'), ex('e', 50), ex('f', 60), ex('g', 20)], 2);
  expect(i.largest.map((x) => x.label)).toEqual(['b', 'f', 'e', 'd', 'c']);
});

test('repayments and deleted expenses are left out', () => {
  const i = buildInsights([
    ex('Dinner', 900, '2026-03-01'),
    ex('Paid back', 10_000, '2026-03-20', { categoryId: 'settlement' }),
    ex('Gone', 10_000, '2026-03-30', { deletedAt: 123 }),
  ], 3);
  expect(i.largest.map((x) => x.label)).toEqual(['Dinner']);
  expect(i).toMatchObject({ dayCount: 1, perDayMinor: 900, perPersonMinor: 300 });
});

test('per day spans first to last expense inclusive, across a month end; amounts are rounded', () => {
  const i = buildInsights([ex('x', 500, '2026-02-27'), ex('y', 500, '2026-03-02')], 3); // Feb 27 to Mar 2: 4 days
  expect(i).toMatchObject({ dayCount: 4, perDayMinor: 250, perPersonMinor: 333 });
  expect(buildInsights([ex('x', 500)], 0).perPersonMinor).toBe(0);
});
