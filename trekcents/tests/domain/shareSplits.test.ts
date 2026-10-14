// Steps E1/E2: balances read EXACT / PERCENT / WEIGHTED splits (docs/HIGH_VALUE_FEATURES_PHASE0.md F4). Nothing writes them yet.
import {
  allocate, AllocationFailure, isEditableShape, isSupportedShape, splitParticipantIds, type Expense, type SplitShare,
} from '../../src/domain/allocate';
import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { summarize } from '../../src/domain/settle';
import { exportCsv } from '../../src/features/sharing/exportModel';
import { day, expense, person, START } from './fixtures';

const people = [person('a'), person('b'), person('c'), person('d')];
const split = (mode: Expense['splitMode'], amount: number, splitShares: SplitShare[], more: Partial<Expense> = {}) =>
  expense(day(2), amount, 'a', { splitMode: mode, splitShares, originalAmountMinor: amount, ...more });
const shares = (e: Expense) => Object.fromEntries(allocate(e, people, START));
const code = (e: Expense) => {
  try { allocate(e, people, START); } catch (err) { return err instanceof AllocationFailure ? err.detail.code : String(err); }
  return 'OK';
};

describe('EXACT', () => {
  test('same currency: the shares are the amounts entered', () => {
    expect(shares(split('EXACT', 1000, [{ participantId: 'a', value: 250 }, { participantId: 'b', value: 750 }]))).toEqual({ a: 250, b: 750 });
  });

  test('foreign currency: converted in proportion, summing to the converted amount', () => {
    // USD 10.00 entered as 3.33 / 3.33 / 3.34, converted to INR 836.67 (83667 minor).
    const e = split('EXACT', 83667, [
      { participantId: 'a', value: 333 }, { participantId: 'b', value: 333 }, { participantId: 'c', value: 334 },
    ], { originalAmountMinor: 1000 });
    const s = shares(e);
    expect(s.a + s.b + s.c).toBe(83667);
    expect(s).toEqual({ a: 27861, b: 27861, c: 27945 });
  });

  test('a zero share leaves that person out of the split', () => {
    const e = split('EXACT', 500, [{ participantId: 'a', value: 500 }, { participantId: 'b', value: 0 }]);
    expect(splitParticipantIds(e, people, START)).toEqual(['a']);
  });

  test('refused when the amounts do not add up to the original amount, or are not whole minor units', () => {
    expect(code(split('EXACT', 1000, [{ participantId: 'a', value: 999 }]))).toBe('BAD_SHARES');
    expect(code(split('EXACT', 1000, [{ participantId: 'a', value: 999.5 }, { participantId: 'b', value: 0.5 }]))).toBe('BAD_SHARES');
    expect(code(split('EXACT', 1000, [{ participantId: 'a', value: '1000' }]))).toBe('BAD_SHARES');
    expect(code(split('EXACT', 1000, [{ participantId: 'a', value: 1000 }], { originalAmountMinor: undefined }))).toBe('BAD_SHARES');
  });
});

describe('PERCENT', () => {
  test('exact decimals, leftover unit to the largest fraction', () => {
    const e = split('PERCENT', 1000, [
      { participantId: 'a', value: '33.33' }, { participantId: 'b', value: '33.33' }, { participantId: 'c', value: '33.34' },
    ]);
    expect(shares(e)).toEqual({ a: 333, b: 333, c: 334 });
  });

  test('mixed decimal places are scaled, never rounded through floats', () => {
    // 0.1 + 0.2 + 99.7 is 100 exactly as decimals (it is not as floats).
    const e = split('PERCENT', 100000, [
      { participantId: 'a', value: '0.1' }, { participantId: 'b', value: '0.2' }, { participantId: 'c', value: '99.7' },
    ]);
    expect(shares(e)).toEqual({ a: 100, b: 200, c: 99700 });
  });

  test('refused unless the percentages are decimal strings that sum to exactly 100', () => {
    expect(code(split('PERCENT', 1000, [{ participantId: 'a', value: '50' }, { participantId: 'b', value: '49.99' }]))).toBe('BAD_SHARES');
    expect(code(split('PERCENT', 1000, [{ participantId: 'a', value: 100 }]))).toBe('BAD_SHARES');
    expect(code(split('PERCENT', 1000, [{ participantId: 'a', value: '-0' }, { participantId: 'b', value: '100' }]))).toBe('BAD_SHARES');
    expect(code(split('PERCENT', 1000, [{ participantId: 'a', value: '1e2' }]))).toBe('BAD_SHARES');
  });
});

describe('WEIGHTED', () => {
  test('two shares and one share', () => {
    expect(shares(split('WEIGHTED', 900, [{ participantId: 'a', value: 2 }, { participantId: 'b', value: 1 }]))).toEqual({ a: 600, b: 300 });
  });

  test('equal weights match the equal split, leftovers to the lowest IDs', () => {
    const weighted = split('WEIGHTED', 1001, ['d', 'b', 'a'].map((participantId) => ({ participantId, value: 5 })));
    const equal = expense(day(2), 1001, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b', 'd'] });
    expect(shares(weighted)).toEqual(shares(equal));
    expect(shares(equal)).toEqual({ a: 334, b: 334, d: 333 });
  });

  test('all-zero weights are an empty split; negative or fractional weights are refused', () => {
    expect(code(split('WEIGHTED', 900, [{ participantId: 'a', value: 0 }]))).toBe('EMPTY_SPLIT');
    expect(code(split('WEIGHTED', 900, [{ participantId: 'a', value: -1 }, { participantId: 'b', value: 2 }]))).toBe('BAD_SHARES');
    expect(code(split('WEIGHTED', 900, [{ participantId: 'a', value: 1.5 }]))).toBe('BAD_SHARES');
  });
});

describe('every share mode', () => {
  test('unknown or repeated people are refused', () => {
    expect(code(split('WEIGHTED', 900, [{ participantId: 'z', value: 1 }]))).toBe('UNKNOWN_PARTICIPANT');
    expect(code(split('WEIGHTED', 900, [{ participantId: 'a', value: 1 }, { participantId: 'a', value: 1 }]))).toBe('BAD_SHARES');
  });

  test('property: shares sum exactly, never go negative, and ignore input order', () => {
    let seed = 7;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 500; i++) {
      const amount = 1 + rand(10_000_000);
      const ids = ['a', 'b', 'c', 'd'].slice(0, 1 + rand(4));
      const weights: SplitShare[] = ids.map((participantId) => ({ participantId, value: rand(1000) }));
      if (weights.every((w) => w.value === 0)) weights[0].value = 1;
      const e = split('WEIGHTED', amount, weights);
      const s = allocate(e, people, START);
      expect([...s.values()].reduce((x, y) => x + y, 0)).toBe(amount);
      expect([...s.values()].every((v) => v >= 0)).toBe(true);
      expect(allocate({ ...e, splitShares: [...weights].reverse() }, people, START)).toEqual(s);
    }
  });

  test('balances add up across modes', () => {
    const s = summarize([
      split('EXACT', 1000, [{ participantId: 'a', value: 200 }, { participantId: 'b', value: 800 }]),
      split('PERCENT', 2000, [{ participantId: 'b', value: '25' }, { participantId: 'c', value: '75' }], { payerParticipantId: 'c' }),
      split('WEIGHTED', 300, [{ participantId: 'a', value: 1 }, { participantId: 'd', value: 2 }], { payerParticipantId: 'd' }),
    ], people, START);
    expect(s.totalMinor).toBe(3300);
    expect(Object.fromEntries([...s.people].map(([id, t]) => [id, t.balanceMinor]))).toEqual({ a: 700, b: -1300, c: 500, d: 100 });
  });
});

describe('shape checks', () => {
  test('balances can read share modes, but the equal-only form must not edit them', () => {
    const e = split('EXACT', 100, [{ participantId: 'a', value: 100 }]);
    expect(isSupportedShape(e)).toBe(true);
    expect(isEditableShape(e)).toBe(false);
    expect(isEditableShape(expense(day(1), 100, 'a'))).toBe(true);
  });

  test('share modes need splitShares; equal modes must not carry them; multiple payers are still unknown', () => {
    expect(isSupportedShape(expense(day(1), 100, 'a', { splitMode: 'PERCENT' }))).toBe(false);
    expect(isSupportedShape(expense(day(1), 100, 'a', { splitShares: [] }))).toBe(false);
    expect(isSupportedShape({ ...split('EXACT', 100, [{ participantId: 'a', value: 100 }]), payerContributions: [] })).toBe(false);
  });

  test('a repayment stays a one-person equal split', () => {
    const repay = split('EXACT', 100, [{ participantId: 'b', value: 100 }], { categoryId: SETTLEMENT_CATEGORY });
    expect(() => summarize([repay], people, START)).toThrow('must go to one person');
  });
});

describe('CSV export', () => {
  test('a share split lists each person with their share in the group currency', () => {
    const e = { ...split('PERCENT', 1000, [{ participantId: 'a', value: '30' }, { participantId: 'b', value: '70' }]),
      groupId: 'g', description: 'Hotel', categoryId: 'stay', originalCurrencyCode: 'INR', rateToGroupCurrency: '1', originalAmountMinor: 1000 };
    const csv = exportCsv({
      detail: { group: { name: 'Goa', groupCurrencyCode: 'INR', accountingStartDate: START } as never, participants: people as never },
      expenses: [{ expense: e, deleted: false, status: 'SYNCED', receipt: null }], categories: new Map(), operations: [], asOf: 0, sample: false,
    });
    expect(csv).toContain('"PERCENT","[""A: 3.00"",""B: 7.00""]"');
  });
});
