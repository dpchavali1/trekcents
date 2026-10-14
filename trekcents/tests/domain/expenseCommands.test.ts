// Expense request contract (spec 4.1, 4.2, 5.1, 8.3): the same parsers and
// group checks run in the app and in Cloud Functions.
import type { Participant } from '../../src/domain/allocate';
import {
  checkExpenseInGroup,
  isBuiltInCategory,
  parseCreateExpense,
  parseDeleteExpense,
  parseExpenseFields,
  parseUpdateExpense,
} from '../../src/domain/expenseCommands';
import { BUILT_IN_CATEGORIES } from '../../src/domain/categories';
import { ValidationError } from '../../src/domain/groupCommands';

const fields = {
  expenseId: 'e1',
  description: ' Dinner ',
  expenseDate: '2026-11-02',
  payerParticipantId: 'pA',
  splitMode: 'AUTO_ELIGIBLE',
  originalCurrencyCode: 'INR',
  originalAmountMinor: 120000,
  originalCurrencyExponent: 2,
  rateToGroupCurrency: '1',
  rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 0,
  convertedGroupAmountMinor: 120000,
  categoryId: 'food',
  categorySource: 'AUTO',
};

const group = { groupCurrencyCode: 'INR', accountingStartDate: '2026-11-01' };
const people: Participant[] = [
  { participantId: 'pA', displayName: 'A', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'pB', displayName: 'B', effectiveFromDate: '2026-11-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'pD', displayName: 'D', effectiveFromDate: '2026-11-04', joiningPolicy: 'PROSPECTIVE' },
];

const field = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ValidationError) return e.field;
    throw e;
  }
  return null;
};

describe('parseExpenseFields', () => {
  test('trims the description and keeps only contract fields', () => {
    expect(parseExpenseFields(fields)).toEqual({ ...fields, description: 'Dinner' });
    expect(field(() => parseExpenseFields({ ...fields, revision: 3 }))).toBe('expense.revision');
    expect(field(() => parseExpenseFields({ ...fields, description: 'x'.repeat(101) }))).toBe('description');
    expect(field(() => parseExpenseFields({ ...fields, description: '   ' }))).toBe('description');
  });

  test('explicit sets are deduplicated and sorted; empty or misplaced sets are refused (spec 4.2)', () => {
    const explicit = { ...fields, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pB', 'pA', 'pB'] };
    expect(parseExpenseFields(explicit).explicitParticipantIds).toEqual(['pA', 'pB']);
    expect(field(() => parseExpenseFields({ ...explicit, explicitParticipantIds: [] }))).toBe('explicitParticipantIds');
    expect(field(() => parseExpenseFields({ ...explicit, explicitParticipantIds: undefined }))).toBe('explicitParticipantIds');
    expect(field(() => parseExpenseFields({ ...fields, explicitParticipantIds: ['pA'] }))).toBe('explicitParticipantIds');
  });

  test('money is integer minor units at the ISO exponent, rates canonical decimal strings', () => {
    expect(field(() => parseExpenseFields({ ...fields, originalAmountMinor: 12.5 }))).toBe('originalAmountMinor');
    expect(field(() => parseExpenseFields({ ...fields, originalAmountMinor: 0 }))).toBe('originalAmountMinor');
    expect(field(() => parseExpenseFields({ ...fields, originalCurrencyExponent: 0 }))).toBe('originalCurrencyExponent');
    expect(field(() => parseExpenseFields({ ...fields, originalCurrencyCode: 'XYZ' }))).toBe('originalCurrencyCode');
    expect(field(() => parseExpenseFields({ ...fields, rateToGroupCurrency: '1.0' }))).toBe('rateToGroupCurrency');
    expect(field(() => parseExpenseFields({ ...fields, rateToGroupCurrency: 1 }))).toBe('rateToGroupCurrency');
  });

  test('requests: revisions are positive integers; create has none', () => {
    const base = { operationId: 'op1', groupId: 'g1' };
    expect(parseCreateExpense({ ...base, expense: fields }).expense.expenseId).toBe('e1');
    expect(field(() => parseCreateExpense({ ...base, expectedRevision: 1, expense: fields }))).toBe('request.expectedRevision');
    expect(parseUpdateExpense({ ...base, expectedRevision: 2, expense: fields }).expectedRevision).toBe(2);
    expect(field(() => parseUpdateExpense({ ...base, expectedRevision: 0, expense: fields }))).toBe('expectedRevision');
    expect(parseDeleteExpense({ ...base, expenseId: 'e1', expectedRevision: 1 })).toEqual({
      ...base, expenseId: 'e1', expectedRevision: 1,
    });
  });
});

describe('checkExpenseInGroup', () => {
  const check = (more: Record<string, unknown>) => checkExpenseInGroup(parseExpenseFields({ ...fields, ...more }), group, people);

  test('payer must exist and have joined by the expense date (spec 3.3)', () => {
    expect(check({})).toBeNull();
    expect(check({ payerParticipantId: 'pZ' })).toEqual({ code: 'INVALID_ARGUMENT', field: 'payerParticipantId' });
    expect(check({ payerParticipantId: 'pD' })).toEqual({ code: 'PAYER_BEFORE_JOIN', date: '2026-11-04' });
    expect(check({ payerParticipantId: 'pD', expenseDate: '2026-11-04' })).toBeNull();
  });

  test('explicit participants must exist in the group, even if they joined later', () => {
    const explicit = { splitMode: 'EXPLICIT_EQUAL' };
    expect(check({ ...explicit, explicitParticipantIds: ['pB', 'pD'] })).toBeNull();
    expect(check({ ...explicit, explicitParticipantIds: ['pB', 'pX'] })).toEqual({
      code: 'INVALID_ARGUMENT', field: 'explicitParticipantIds',
    });
  });

  test('converted amount must be exactly what the stored rate gives (spec 5.1)', () => {
    expect(check({ rateToGroupCurrency: '2' })).toEqual({ code: 'INVALID_ARGUMENT', field: 'rateSource' });
    expect(check({ convertedGroupAmountMinor: 120001 })).toEqual({ code: 'INVALID_ARGUMENT', field: 'convertedGroupAmountMinor' });
    // 12.34 USD at 83.2 = 1026.688 INR → 1026.69 (HALF_UP)
    const usd = { originalCurrencyCode: 'USD', originalAmountMinor: 1234, rateToGroupCurrency: '83.2', rateSource: 'MANUAL' };
    expect(check({ ...usd, convertedGroupAmountMinor: 102669 })).toBeNull();
    expect(check({ ...usd, convertedGroupAmountMinor: 102668 })).toEqual({ code: 'INVALID_ARGUMENT', field: 'convertedGroupAmountMinor' });
    expect(check({ ...usd, rateSource: 'SAME_CURRENCY', convertedGroupAmountMinor: 102669 })).toEqual({
      code: 'INVALID_ARGUMENT', field: 'rateSource',
    });
  });
});

describe('repayments', () => {
  const repay = { categoryId: 'settlement', categorySource: 'USER', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pB'] };
  const check = (more: Record<string, unknown>) => checkExpenseInGroup(parseExpenseFields({ ...fields, ...repay, ...more }), group, people);

  test('settlement is a known category but not one people can pick', () => {
    expect(isBuiltInCategory('settlement')).toBe(true);
    expect(BUILT_IN_CATEGORIES.some((c) => (c.id as string) === 'settlement')).toBe(false);
  });

  test('one person pays exactly one other person, in the group currency', () => {
    expect(check({})).toBeNull();
    expect(check({ explicitParticipantIds: ['pB', 'pD'] })).toEqual({ code: 'INVALID_ARGUMENT', field: 'explicitParticipantIds' });
    expect(check({ explicitParticipantIds: ['pA'] })).toEqual({ code: 'INVALID_ARGUMENT', field: 'explicitParticipantIds' });
    expect(check({ splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined })).toEqual({ code: 'INVALID_ARGUMENT', field: 'splitMode' });
    expect(check({ originalCurrencyCode: 'USD', originalCurrencyExponent: 2, rateSource: 'MANUAL', rateToGroupCurrency: '1' }))
      .toEqual({ code: 'INVALID_ARGUMENT', field: 'originalCurrencyCode' });
  });

  test('the payer must still have joined by the date', () => {
    expect(check({ payerParticipantId: 'pD' })).toEqual({ code: 'PAYER_BEFORE_JOIN', date: '2026-11-04' });
  });
});

describe('share-mode splits (step E2)', () => {
  const exact = (splitShares: unknown, more: Record<string, unknown> = {}) => ({ ...fields, splitMode: 'EXACT', splitShares, ...more });
  const check = (more: Record<string, unknown>) => checkExpenseInGroup(parseExpenseFields(more), group, people);
  const bad = { code: 'INVALID_ARGUMENT', field: 'splitShares' };

  test('shares are sorted, zero shares dropped, and each mode keeps its value type', () => {
    expect(parseExpenseFields(exact([{ participantId: 'pB', value: 20000 }, { participantId: 'pA', value: 100000 }, { participantId: 'pD', value: 0 }])).splitShares)
      .toEqual([{ participantId: 'pA', value: 100000 }, { participantId: 'pB', value: 20000 }]);
    expect(parseExpenseFields({ ...fields, splitMode: 'PERCENT', splitShares: [{ participantId: 'pA', value: '12.5' }, { participantId: 'pB', value: '87.5' }] }).splitShares)
      .toEqual([{ participantId: 'pA', value: '12.5' }, { participantId: 'pB', value: '87.5' }]);
    expect(parseExpenseFields({ ...fields, splitMode: 'WEIGHTED', splitShares: [{ participantId: 'pA', value: 2 }] }).explicitParticipantIds).toBeUndefined();
  });

  test('malformed shares are refused', () => {
    for (const shares of [
      [], 'pA', [{ participantId: 'pA', value: 1.5 }], [{ participantId: 'pA', value: -1 }],
      [{ participantId: 'pA', value: '100' }], [{ participantId: 'pA', value: 0 }],
      [{ participantId: 'pA', value: 60000 }, { participantId: 'pA', value: 60000 }],
    ]) expect(field(() => parseExpenseFields(exact(shares)))).toBe('splitShares');
    expect(field(() => parseExpenseFields(exact([{ participantId: 'pA', value: 1, extra: 1 }])))).toBe('splitShares.extra');
    // Percent strings are canonical: no float tricks, no padding, so equal splits compare equal.
    for (const value of [50, '50.0', '050', '1e2', '-5', '.5', '12.123456789'])
      expect(field(() => parseExpenseFields({ ...fields, splitMode: 'PERCENT', splitShares: [{ participantId: 'pA', value }] }))).toBe('splitShares');
  });

  test('modes and fields must match', () => {
    expect(field(() => parseExpenseFields({ ...fields, splitMode: 'EXACT' }))).toBe('splitShares');
    expect(field(() => parseExpenseFields({ ...fields, splitShares: [{ participantId: 'pA', value: 1 }] }))).toBe('splitShares');
    expect(field(() => parseExpenseFields(exact([{ participantId: 'pA', value: 120000 }], { explicitParticipantIds: ['pA'] })))).toBe('explicitParticipantIds');
  });

  test('in the group: shares must add up, name known people, and skip anyone who has left', () => {
    expect(check(exact([{ participantId: 'pA', value: 100000 }, { participantId: 'pB', value: 20000 }]))).toBeNull();
    expect(check(exact([{ participantId: 'pA', value: 100000 }, { participantId: 'pB', value: 19999 }]))).toEqual(bad);
    expect(check({ ...fields, splitMode: 'PERCENT', splitShares: [{ participantId: 'pA', value: '50' }, { participantId: 'pB', value: '49.9' }] })).toEqual(bad);
    expect(check(exact([{ participantId: 'pX', value: 120000 }]))).toEqual(bad);
    const left: Participant[] = [people[0], { ...people[1], leftDate: '2026-11-02' }];
    expect(checkExpenseInGroup(parseExpenseFields(exact([{ participantId: 'pA', value: 60000 }, { participantId: 'pB', value: 60000 }])), group, left)).toEqual(bad);
  });

  test('a repayment cannot use a share mode', () => {
    expect(check(exact([{ participantId: 'pB', value: 120000 }], { categoryId: 'settlement' }))).toEqual({ code: 'INVALID_ARGUMENT', field: 'splitMode' });
  });
});

describe('several payers (step E4b)', () => {
  const c = (participantId: string, amountMinor: unknown) => ({ participantId, amountMinor });
  const paid = (payerContributions: unknown, more: Record<string, unknown> = {}) => ({ ...fields, payerContributions, ...more });
  const check = (more: Record<string, unknown>) => checkExpenseInGroup(parseExpenseFields(more), group, people);
  const bad = { code: 'INVALID_ARGUMENT', field: 'payerContributions' };

  test('canonical: sorted, zero amounts dropped, and absent for one payer', () => {
    expect(parseExpenseFields(paid([c('pB', 20000), c('pA', 100000), c('pD', 0)])).payerContributions)
      .toEqual([c('pA', 100000), c('pB', 20000)]);
    expect(parseExpenseFields(fields).payerContributions).toBeUndefined();
  });

  test('malformed, single-payer or wrongly named contributions are refused', () => {
    for (const list of [
      [], 'pA', [c('pA', 120000)], [c('pA', 120000), c('pB', 0)], [c('pA', 60000.5), c('pB', 59999.5)],
      [c('pA', -1), c('pB', 120001)], [c('pA', 60000), c('pA', 60000)], [c('pA', '60000'), c('pB', 60000)],
      [c('pA', 20000), c('pB', 100000)], // payerParticipantId must be the largest contributor
    ]) expect(field(() => parseExpenseFields(paid(list)))).toBe('payerContributions');
    // A tie goes to the lowest ID.
    expect(parseExpenseFields(paid([c('pB', 60000), c('pA', 60000)])).payerParticipantId).toBe('pA');
    expect(field(() => parseExpenseFields(paid([c('pB', 60000), c('pA', 60000)], { payerParticipantId: 'pB' })))).toBe('payerContributions');
    expect(field(() => parseExpenseFields(paid([{ participantId: 'pA', amountMinor: 1, extra: 1 }, c('pB', 1)])))).toBe('payerContributions.extra');
  });

  test('in the group: they add up to the amount, name known people, and every payer has joined and not left', () => {
    expect(check(paid([c('pA', 70000), c('pB', 50000)]))).toBeNull();
    expect(check(paid([c('pA', 70000), c('pB', 49999)]))).toEqual(bad);
    expect(check(paid([c('pA', 70000), c('pX', 50000)]))).toEqual(bad);
    expect(check(paid([c('pA', 70000), c('pD', 50000)]))).toEqual({ code: 'PAYER_BEFORE_JOIN', date: '2026-11-04' });
    const left: Participant[] = [people[0], { ...people[1], leftDate: '2026-11-02' }];
    expect(checkExpenseInGroup(parseExpenseFields(paid([c('pA', 70000), c('pB', 50000)])), group, left)).toEqual(bad);
  });

  test('a foreign-currency bill: contributions are in the original currency', () => {
    const usd = { ...fields, originalCurrencyCode: 'USD', originalAmountMinor: 1000, rateToGroupCurrency: '83.667', rateSource: 'MANUAL', convertedGroupAmountMinor: 83667 };
    expect(check(paid([c('pA', 600), c('pB', 400)], usd))).toBeNull();
  });

  test('a repayment has one payer', () => {
    expect(check(paid([c('pA', 70000), c('pB', 50000)], { categoryId: 'settlement', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pD'], expenseDate: '2026-11-05' })))
      .toEqual(bad);
  });
});
