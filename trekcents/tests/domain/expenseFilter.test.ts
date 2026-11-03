import { compileFilters, filtersActive, involvedIds, matchesFilters, namedInSplit, NO_FILTERS, periodRange } from '../../src/domain/expenseFilter';

const lunch = { description: 'Beach LUNCH', categoryId: 'food', payerParticipantId: 'a' };
const taxi = { description: 'Taxi', payerParticipantId: 'b' }; // no category means Other

test('no filters match everything and are not "active"', () => {
  expect(matchesFilters(lunch, NO_FILTERS)).toBe(true);
  expect(filtersActive(NO_FILTERS)).toBe(false);
  expect(filtersActive({ ...NO_FILTERS, text: '   ' })).toBe(false);
});

test('text is a case-insensitive substring of the description, ignoring surrounding spaces', () => {
  expect(matchesFilters(lunch, { ...NO_FILTERS, text: ' lunch ' })).toBe(true);
  expect(matchesFilters(lunch, { ...NO_FILTERS, text: 'dinner' })).toBe(false);
});

test('the row label is searched too', () => {
  expect(matchesFilters({ description: 'Repayment', categoryId: 'settlement', payerParticipantId: 'b' }, { ...NO_FILTERS, text: 'asha' }, 'Bala paid Asha')).toBe(true);
});

test('category and payer must both match; a missing category is Other', () => {
  expect(matchesFilters(lunch, { ...NO_FILTERS, categoryId: 'food', payerId: 'a' })).toBe(true);
  expect(matchesFilters(lunch, { ...NO_FILTERS, categoryId: 'food', payerId: 'b' })).toBe(false);
  expect(matchesFilters(taxi, { ...NO_FILTERS, categoryId: 'other' })).toBe(true);
  expect(matchesFilters(taxi, { ...NO_FILTERS, categoryId: 'food' })).toBe(false);
  expect(filtersActive({ ...NO_FILTERS, payerId: 'a' })).toBe(true);
});

describe('richer filters', () => {
  const coffee = { description: 'Coffee', categoryId: 'food', payerParticipantId: 'a', expenseDate: '2026-10-05', originalAmountMinor: 4218, originalCurrencyCode: 'USD', convertedGroupAmountMinor: 350000 };
  const facts = { today: '2026-10-13', groupCurrencyCode: 'INR', involved: ['a', 'b'], hasReceipt: false, unsynced: true };

  test('a number searches the amount, in the paid or the group currency', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '42' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '42.18' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '42.1' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '3,500' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '43' }, facts)).toBe(false);
    // Malformed grouping is not read as 3500 (or 4218): "35,00" must not become 3500.
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '35,00' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, text: '3,5,00' }, facts)).toBe(false);
  });
  test('a malformed amount bound is ignored instead of being read 100x larger', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, maxAmount: '34,00' }, facts)).toBe(true); // was read as 3400, hiding the 3500 coffee
    expect(matchesFilters(coffee, { ...NO_FILTERS, minAmount: '3,000.50', maxAmount: '3,500' }, facts)).toBe(true);
  });
  test('involves matches the payer or anyone sharing the cost', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, involvesId: 'b' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, involvesId: 'c' }, facts)).toBe(false);
  });
  test('date periods', () => {
    expect(periodRange('last7', '2026-10-13')).toEqual(['2026-10-07', '2026-10-13']);
    expect(periodRange('thisMonth', '2026-10-13')).toEqual(['2026-10-01', '2026-10-13']);
    expect(periodRange('lastMonth', '2026-03-05')).toEqual(['2026-02-01', '2026-02-28']);
    expect(periodRange('lastMonth', '2026-01-10')).toEqual(['2025-12-01', '2025-12-31']);
    expect(matchesFilters(coffee, { ...NO_FILTERS, period: 'last7' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, period: 'thisMonth' }, facts)).toBe(true);
  });
  test('receipt and not-yet-synced flags', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, flag: 'receipt' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, flag: 'unsynced' }, facts)).toBe(true);
    expect(filtersActive({ ...NO_FILTERS, period: 'last7' })).toBe(true);
  });
  test('custom date range is inclusive and replaces the period', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, dateFrom: '2026-10-05', dateTo: '2026-10-05' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, dateFrom: '2026-10-06' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, dateTo: '2026-10-04' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, period: 'last7', dateFrom: '2026-10-01' }, facts)).toBe(true);
    expect(filtersActive({ ...NO_FILTERS, dateTo: '2026-10-04' })).toBe(true);
  });
  test('amount range uses the group amount, or the paid amount once a currency is chosen', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, minAmount: '3,000', maxAmount: '4000' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, minAmount: '3500.01' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, maxAmount: '3499' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, currency: 'USD', minAmount: '42.18', maxAmount: '42.18' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, currency: 'USD', minAmount: '43' }, facts)).toBe(false);
    expect(matchesFilters(coffee, { ...NO_FILTERS, minAmount: 'abc' }, facts)).toBe(true); // unparseable = no bound
  });
  test('currency filter', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, currency: 'USD' }, facts)).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, currency: 'EUR' }, facts)).toBe(false);
  });
  test('needs attention flag', () => {
    expect(matchesFilters(coffee, { ...NO_FILTERS, flag: 'attention' }, { ...facts, needsAttention: true })).toBe(true);
    expect(matchesFilters(coffee, { ...NO_FILTERS, flag: 'attention' }, { ...facts, needsAttention: false })).toBe(false);
  });
  test('1,000 expenses filter in under 150ms', () => {
    const list = Array.from({ length: 1000 }, (_, i) => ({
      description: `Expense number ${i} at Cafe ${i % 7}`, categoryId: i % 3 ? 'food' : 'other', payerParticipantId: i % 2 ? 'a' : 'b',
      expenseDate: `2026-10-${String((i % 28) + 1).padStart(2, '0')}`, originalAmountMinor: 1000 + i, originalCurrencyCode: 'USD', convertedGroupAmountMinor: 80000 + i * 10,
    }));
    const f = { ...NO_FILTERS, text: 'cafe 3', categoryId: 'food', dateFrom: '2026-10-02', minAmount: '10', maxAmount: '15', currency: 'USD' };
    const run = () => { const t = performance.now(); const test = compileFilters(f); const n = list.filter((e) => test(e, facts)).length; return [performance.now() - t, n] as const; };
    run(); // warm the lowercase cache (it is computed once per expense)
    const [ms, n] = run();
    expect(n).toBeGreaterThan(0);
    expect(ms).toBeLessThan(150);
  });
});

test('namedInSplit: the people a split names; an everyone-split names nobody in particular', () => {
  expect(namedInSplit({ splitMode: 'AUTO_ELIGIBLE' })).toBeUndefined();
  expect(namedInSplit({ splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'c'] })).toEqual(['a', 'c']);
  expect(namedInSplit({ splitMode: 'WEIGHTED', splitShares: [{ participantId: 'b', value: 2 }] })).toEqual(['b']);
});

describe('With filter uses date-aware allocation membership (R06)', () => {
  const base = { description: 'Dinner', payerParticipantId: 'a', convertedGroupAmountMinor: 1000 };
  const people = [
    { participantId: 'a', displayName: 'A', effectiveFromDate: '2026-01-01', joiningPolicy: 'PROSPECTIVE' as const },
    { participantId: 'b', displayName: 'B', effectiveFromDate: '2026-03-01', joiningPolicy: 'PROSPECTIVE' as const },
    { participantId: 'c', displayName: 'C', effectiveFromDate: '2026-01-01', joiningPolicy: 'PROSPECTIVE' as const, leftDate: '2026-04-01' },
  ];
  const e = (more: object) => ({ expenseId: 'e', expenseDate: '2026-02-01', splitMode: 'AUTO_ELIGIBLE' as const, ...base, ...more });
  const withP = (x: ReturnType<typeof e>, id: string) =>
    matchesFilters(x, { ...NO_FILTERS, involvesId: id }, { involved: involvedIds(x as never, people, '2026-01-01') });

  test('an automatic expense before someone joined does not match them', () => {
    expect(withP(e({}), 'b')).toBe(false);
    expect(withP(e({}), 'a')).toBe(true);
    expect(withP(e({ expenseDate: '2026-03-02' }), 'b')).toBe(true);
  });
  test('an automatic expense after someone left does not match them', () => {
    expect(withP(e({ expenseDate: '2026-03-31' }), 'c')).toBe(true);
    expect(withP(e({ expenseDate: '2026-04-02' }), 'c')).toBe(false);
  });
  test('payers are always involved, including secondary payers', () => {
    const x = e({ expenseDate: '2026-04-02', payerParticipantId: 'c', payerContributions: [{ participantId: 'c', amountMinor: 600 }, { participantId: 'a', amountMinor: 400 }] });
    expect(withP(x, 'c')).toBe(true);
  });
  test('explicit and share splits still match the named people only', () => {
    const x = e({ splitMode: 'EXPLICIT_EQUAL' as never, explicitParticipantIds: ['a', 'c'] });
    expect(withP(x, 'c')).toBe(true);
    expect(withP(x, 'b')).toBe(false);
  });
  test('an expense the allocator cannot read is not hidden by the filter', () => {
    const x = e({ splitMode: 'FUTURE_MODE' as never });
    expect(involvedIds(x as never, people, '2026-01-01')).toBeUndefined();
    expect(withP(x, 'b')).toBe(true);
  });
  test('the other filters combine with With', () => {
    const x = e({ categoryId: 'food' });
    const f = { ...NO_FILTERS, involvesId: 'a', categoryId: 'food', text: 'dinn' };
    expect(matchesFilters(x, f, { involved: involvedIds(x as never, people, '2026-01-01') })).toBe(true);
    expect(matchesFilters(x, { ...f, categoryId: 'travel' }, { involved: involvedIds(x as never, people, '2026-01-01') })).toBe(false);
  });
});
