// Steps E4a/E4b: balances, history and approvals read payerContributions (docs/HIGH_VALUE_FEATURES_PHASE0.md F4).
import {
  AllocationFailure, isEditableShape, isSupportedShape, paidAmounts, participationBoundary, payerError, payerIds, type Expense, type PayerContribution,
} from '../../src/domain/allocate';
import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { diffExpense } from '../../src/domain/history';
import { reviewLines, type ExpenseSnap } from '../../src/domain/requestReview';
import { summarize } from '../../src/domain/settle';
import { day, expense, person, START } from './fixtures';

const people = [person('a'), person('b'), person('c'), person('d', day(5))];
const paid = (amount: number, payerContributions: PayerContribution[] | null, more: Partial<Expense> = {}) =>
  expense(day(6), amount, payerContributions?.[0]?.participantId ?? 'a', { originalAmountMinor: amount, payerContributions, ...more });
const amounts = (e: Expense) => Object.fromEntries(paidAmounts(e, people));
const code = (e: Expense) => {
  try { paidAmounts(e, people); } catch (err) { return err instanceof AllocationFailure ? err.detail.code : String(err); }
  return 'OK';
};
const c = (participantId: string, amountMinor: number): PayerContribution => ({ participantId, amountMinor });

describe('paidAmounts', () => {
  test('one payer: the whole converted amount', () => {
    expect(amounts(expense(day(1), 900, 'b'))).toEqual({ b: 900 });
    expect(amounts(paid(900, null, { payerParticipantId: 'c' }))).toEqual({ c: 900 });
  });

  test('same currency: each pays what they entered; zero contributions are left out', () => {
    expect(amounts(paid(1000, [c('a', 600), c('b', 400), c('c', 0)]))).toEqual({ a: 600, b: 400 });
  });

  test('foreign currency: converted in proportion, summing to the converted amount', () => {
    // USD 10.00 paid as 3.33 / 3.33 / 3.34, converted to INR 836.67.
    const e = paid(83667, [c('a', 333), c('b', 333), c('c', 334)], { originalAmountMinor: 1000 });
    expect(amounts(e)).toEqual({ a: 27861, b: 27861, c: 27945 });
  });

  test('refused when they do not add up, repeat a person, are not whole units, or leave out the named payer', () => {
    expect(code(paid(1000, [c('a', 600), c('b', 300)]))).toBe('BAD_PAYERS');
    expect(code(paid(1000, [c('a', 500), c('a', 500)]))).toBe('BAD_PAYERS');
    expect(code(paid(1000, [c('a', 500.5), c('b', 499.5)]))).toBe('BAD_PAYERS');
    expect(code(paid(1000, [c('a', 1100), c('b', -100)]))).toBe('BAD_PAYERS');
    expect(code(paid(1000, [c('a', 0), c('b', 1000)]))).toBe('BAD_PAYERS');
    expect(code(paid(1000, []))).toBe('BAD_PAYERS');
    expect(code(paid(1000, [c('a', 500), c('z', 500)]))).toBe('UNKNOWN_PAYER');
  });

  test('property: payments sum exactly and ignore input order', () => {
    let seed = 11;
    const rand = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 300; i++) {
      const original = 1 + rand(1_000_000);
      const converted = 1 + rand(100_000_000);
      const a = rand(original + 1);
      const list = [c('a', original - a), c('b', a)];
      const e = paid(converted, list, { originalAmountMinor: original, payerParticipantId: original - a > 0 ? 'a' : 'b' });
      const p = paidAmounts(e, people);
      expect([...p.values()].reduce((x, y) => x + y, 0)).toBe(converted);
      expect(paidAmounts({ ...e, payerContributions: [...list].reverse() }, people)).toEqual(p);
    }
  });
});

describe('balances', () => {
  test('every payer is credited with what they paid', () => {
    // 900 split by a, b, c; a paid 600, b paid 300.
    const s = summarize([paid(900, [c('a', 600), c('b', 300)])], people.slice(0, 3), START);
    expect(Object.fromEntries([...s.people].map(([id, t]) => [id, [t.paidMinor, t.balanceMinor]]))).toEqual({
      a: [600, 300], b: [300, 0], c: [0, -300],
    });
    expect(s.totalMinor).toBe(900);
  });

  test('a repayment must have one payer', () => {
    const repay = paid(500, [c('a', 500)], { categoryId: SETTLEMENT_CATEGORY, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b'] });
    expect(() => summarize([repay], people, START)).toThrow('must have one payer');
  });
});

describe('date rules', () => {
  test('payerIds lists the named payer first, then every other non-zero contributor', () => {
    expect(payerIds(paid(1000, [c('b', 400), c('a', 600), c('c', 0)], { payerParticipantId: 'a' }))).toEqual(['a', 'b']);
    expect(payerIds(expense(day(1), 100, 'c'))).toEqual(['c']);
  });

  test('every contributor must have joined by the expense date', () => {
    const e = paid(1000, [c('a', 600), c('d', 400)], { expenseDate: day(3) });
    expect(payerError(e, people, START)).toEqual({ code: 'PAYER_BEFORE_JOIN', participantId: 'd', effectiveFromDate: day(5) });
    expect(payerError({ ...e, expenseDate: day(5) }, people, START)).toBeNull();
  });

  test('a contributor who is not the named payer still keeps their leaving date after the expense', () => {
    const e = paid(1000, [c('a', 600), c('b', 400)], { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'] });
    expect(participationBoundary('b', [e], people, START, day(2))).toBe(day(7));
  });
});

describe('editing', () => {
  test('balances read several payers, but the one-payer forms may not open them', () => {
    const e = paid(1000, [c('a', 600), c('b', 400)]);
    expect(isSupportedShape(e)).toBe(true);
    expect(isEditableShape(e)).toBe(false);
    expect(isEditableShape(expense(day(1), 100, 'a'))).toBe(true);
  });
});

describe('history and review', () => {
  test('a change in who paid how much is a payer change', () => {
    const a = { payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', payerContributions: [c('a', 600), c('b', 400)] } as never;
    const b = { payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', payerContributions: [c('a', 700), c('b', 300)] } as never;
    expect(diffExpense(a, b).map((x) => x.field)).toEqual(['payer']);
    expect(diffExpense(a, a)).toEqual([]);
  });

  test('approvals list every payer with what they paid', () => {
    const snap = (payers?: ExpenseSnap['payers']): ExpenseSnap => ({ description: 'Hotel', amountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR',
      rate: '1', payerParticipantId: 'a', expenseDate: day(6), splitMode: 'AUTO_ELIGIBLE', splitIds: ['a', 'b'], receiptId: null, ...(payers && { payers }) });
    const tx = (k: string, p: readonly unknown[] = []) => k.replace(/\{(\d)\}/g, (_, i) => String(p[+i]));
    const fmt = (m: number) => String(m);
    const lines = reviewLines({ before: snap(), after: snap([c('a', 600), c('b', 400)]), names: { a: 'Asha', b: 'Balu' } }, false, 'INR', tx, fmt);
    expect(lines).toEqual(['Paid by: Asha → Asha 600, Balu 400']);
  });
});
