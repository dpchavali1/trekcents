import { buildInsights } from '../../src/domain/insights';
import { tripWrapUpText } from '../../src/domain/tripWrapUp';

const e = (id: string, date: string, minor: number, description = '') => ({ expenseId: id, expenseDate: date, convertedGroupAmountMinor: minor, description }) as never;
const labels = { heading: 'Wrap-up: {0}', total: 'Total', perPerson: 'Per person', days: 'Days', biggest: 'Biggest', priciestDay: 'Priciest day', topCategory: 'Top category', paidMost: 'Paid the most' };

test('priciestDay sums per calendar day and breaks ties by the earlier date', () => {
  const x = buildInsights([e('1', '2026-02-01', 300), e('2', '2026-02-02', 200), e('3', '2026-02-02', 100), e('4', '2026-02-03', 50)], 2);
  expect(x.priciestDay).toEqual({ date: '2026-02-01', minor: 300 });
  expect(buildInsights([], 2).priciestDay).toBeNull();
});

test('wrap-up lists the numbers and drops lines it has no data for', () => {
  const insights = buildInsights([e('1', '2026-02-01', 900, 'Hotel'), e('2', '2026-02-03', 300)], 2);
  const input = { groupName: 'Goa', totalMinor: 1200, peopleCount: 2, insights, topCategory: { label: 'Lodging', minor: 900 }, topPayer: { name: 'Asha', paidMinor: 1000 }, day: (d: string) => d, money: (n: number) => `$${n / 100}` };
  const text = tripWrapUpText(input, labels);
  expect(text.split('\n')).toEqual(['Wrap-up: Goa', 'Total: $12', 'Per person: $6', 'Days: 3', 'Biggest: Hotel ($9)', 'Priciest day: 2026-02-01 ($9)', 'Top category: Lodging ($9)', 'Paid the most: Asha ($10)']);
  const solo = tripWrapUpText({ ...input, peopleCount: 1 }, labels);
  expect(solo).not.toContain('Per person'); expect(solo).not.toContain('Paid the most');
});
