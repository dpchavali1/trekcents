import { printableHtml } from '../../src/domain/printableHtml';

test('escapes every value and drops empty sections', () => {
  const html = printableHtml({ title: 'Goa <trip>', subtitle: 'a & b', facts: [['Total', '₹1,200']], footer: 'f',
    sections: [{ heading: 'People', head: ['Name', 'Paid'], rows: [['<b>Asha</b>', '₹5']] }, { heading: 'Empty', rows: [] }] });
  expect(html).toContain('<title>Goa &lt;trip&gt;</title>');
  expect(html).toContain('a &amp; b');
  expect(html).toContain('&lt;b&gt;Asha&lt;/b&gt;');
  expect(html).not.toContain('<b>');
  expect(html).toContain('₹1,200');
  expect(html).not.toContain('Empty');
});

import { buildInsights } from '../../src/domain/insights';
import { tripSummaryDoc } from '../../src/domain/tripSummaryDoc';

test('trip summary doc has the facts, people, transfers and categories', () => {
  const insights = buildInsights([{ expenseId: 'a', expenseDate: '2026-02-01', convertedGroupAmountMinor: 1000, description: 'Hotel' } as never], 2);
  const l = { heading: 'Trip: {0}', total: 'Total', perPerson: 'Per person', days: 'Days', biggest: 'Biggest', priciestDay: 'Priciest', topCategory: 'Top', paidMost: 'Paid most',
    subtitle: 'On {0}', people: 'People', name: 'Name', paid: 'Paid', share: 'Share', balance: 'Balance', toSettle: 'To settle', allSettled: 'All settled', byCategory: 'By category', disclaimer: 'No money moved' };
  const doc = tripSummaryDoc({ groupName: 'Goa', totalMinor: 1000, peopleCount: 2, insights, topCategory: null, topPayer: { name: 'A', paidMinor: 1000 }, day: (d) => d, money: (n) => `$${n / 100}`,
    people: [{ name: 'A', paidMinor: 1000, shareMinor: 500, balanceMinor: 500 }, { name: 'B', paidMinor: 0, shareMinor: 500, balanceMinor: -500 }],
    transfers: [{ from: 'B', to: 'A', amountMinor: 500 }], categories: [], generatedOn: '2026-02-05' }, l);
  expect(doc.title).toBe('Trip: Goa'); expect(doc.subtitle).toBe('On 2026-02-05');
  expect(doc.facts.map((f) => f[0])).toEqual(['Total', 'Per person', 'Days', 'Biggest', 'Priciest', 'Paid most']);
  expect(doc.sections[0].rows[1]).toEqual(['B', '$0', '$5', '$-5']);
  expect(doc.sections[1].rows).toEqual([['B → A', '$5']]);
  expect(doc.sections[2].rows).toEqual([]);
});
