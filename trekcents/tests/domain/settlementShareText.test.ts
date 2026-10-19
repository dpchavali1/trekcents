import { settlementShareText, type ExportSnapshot } from '../../src/features/sharing/exportModel';
import * as settle from '../../src/domain/settle';

const labels = { heading: 'Settle up: {0}', total: 'Total', paidSuffix: 'paid {0}', toSettle: 'To settle', allSettled: 'All settled up', viewLink: 'View balances' };
const snap = (): ExportSnapshot => ({
  asOf: 0, sample: false, categories: new Map(),
  detail: { group: { name: 'Chicago', groupCurrencyCode: 'USD', accountingStartDate: '2026-01-01' }, participants: [{ participantId: 'a', displayName: 'Ann' }, { participantId: 'b', displayName: 'Bob' }] },
  expenses: [{ deleted: false, status: 'SYNCED', expense: { expenseId: 'e1', expenseDate: '2026-02-01', description: 'Hotel', categoryId: 'lodging', splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'USD', originalAmountMinor: 1000, rateToGroupCurrency: '1', convertedGroupAmountMinor: 1000, payerParticipantId: 'a', eligibleParticipantIds: ['a', 'b'] } }],
} as unknown as ExportSnapshot);

test('lists payers, transfers and the optional link', () => {
  // Money formatting may add invisible bidi/space characters; compare on plain ASCII spacing.
  const text = settlementShareText(snap(), labels, 'https://x.test/g/1').replace(/[ ‎‏⁠]/g, ' ');
  expect(text).toContain('Settle up: Chicago');
  expect(text).toMatch(/• Ann paid USD\s?10\.00/);
  expect(text).toMatch(/Bob → Ann: USD\s?5\.00/);
  expect(text.endsWith('View balances: https://x.test/g/1')).toBe(true);
  expect(settlementShareText(snap(), labels)).not.toContain('View balances');
});
