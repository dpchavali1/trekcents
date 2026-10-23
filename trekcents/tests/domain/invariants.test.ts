// Cheap invariants from the 2026-10 review: negative amounts fail closed, expense order never changes balances, and a
// randomized mix of split modes, payers and currencies always nets to zero. Seeded LCG like settle.test.ts: no dependency.
import { allocate, AllocationFailure, largestRemainder, type Expense, type SplitShare } from '../../src/domain/allocate';
import { summarize } from '../../src/domain/settle';
import { day, expense, person, START } from './fixtures';

const people = [person('a'), person('b'), person('c'), person('d')];
const ids = people.map((p) => p.participantId);
const balances = (es: Expense[]) => Object.fromEntries([...summarize(es, people, START).people].map(([id, t]) => [id, t.balanceMinor]));

function rng(seed: number) {
  let s = seed;
  const rand = (n: number) => (s = (s * 1103515245 + 12345) % 2147483648) % n;
  return rand;
}

// Splits `total` into `k` positive parts (total >= k).
function parts(rand: (n: number) => number, total: number, k: number): number[] {
  const cuts = new Set<number>();
  while (cuts.size < k - 1) cuts.add(1 + rand(total - 1));
  const sorted = [0, ...[...cuts].sort((x, y) => x - y), total];
  return sorted.slice(1).map((c, i) => c - sorted[i]);
}

// A random expense: any share mode or an equal split, one or several payers, same or foreign currency.
function randomExpense(rand: (n: number) => number): Expense {
  const original = 1000 + rand(5_000_000);
  const foreign = rand(2) === 1;
  const converted = foreign ? 1000 + rand(5_000_000) : original;
  const pick = (k: number) => ids.slice(rand(4 - k + 1), undefined).slice(0, k);
  const mode = ['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL', 'EXACT', 'PERCENT', 'WEIGHTED'][rand(5)] as Expense['splitMode'];
  const sharers = pick(1 + rand(4));
  let splitShares: SplitShare[] | undefined;
  if (mode === 'EXACT') splitShares = parts(rand, original, sharers.length).map((value, i) => ({ participantId: sharers[i], value }));
  if (mode === 'PERCENT') splitShares = parts(rand, 100, Math.min(sharers.length, 100)).map((v, i) => ({ participantId: sharers[i], value: String(v) }));
  if (mode === 'WEIGHTED') splitShares = sharers.map((participantId) => ({ participantId, value: 1 + rand(50) }));
  const payers = pick(1 + rand(3));
  const payerContributions = payers.length > 1
    ? parts(rand, original, payers.length).map((amountMinor, i) => ({ participantId: payers[i], amountMinor })) : null;
  return expense(day(2 + rand(5)), converted, payers[0], {
    splitMode: mode, splitShares, explicitParticipantIds: mode === 'EXPLICIT_EQUAL' ? sharers : undefined,
    originalAmountMinor: original, payerContributions,
    ...(foreign && { originalCurrencyCode: 'EUR', rateToGroupCurrency: '1.1' }),
  } as Partial<Expense>);
}

describe('largestRemainder amounts', () => {
  const weights = new Map([['a', 1n], ['b', 1n], ['c', 1n]]);
  test('negative amounts fail closed instead of coming back a unit short', () => {
    for (const amount of [-1, -2, -100]) {
      expect(() => largestRemainder(amount, weights)).toThrow(AllocationFailure);
    }
    expect(() => allocate(expense(day(2), -5, 'a'), people, START)).toThrow(AllocationFailure);
  });

  test('zero still allocates, to everyone as zero', () => {
    expect(largestRemainder(0, weights)).toEqual(new Map([['a', 0], ['b', 0], ['c', 0]]));
  });
});

describe('balance invariants', () => {
  test('shuffling expense order gives identical balances', () => {
    const rand = rng(2026);
    for (let i = 0; i < 200; i++) {
      const es = Array.from({ length: 2 + rand(8) }, () => randomExpense(rand));
      const shuffled = [...es];
      for (let j = shuffled.length - 1; j > 0; j--) {
        const k = rand(j + 1);
        [shuffled[j], shuffled[k]] = [shuffled[k], shuffled[j]];
      }
      expect(balances(shuffled)).toEqual(balances(es));
    }
  });

  test('mixed split modes, multiple payers and foreign currency always net to zero', () => {
    const rand = rng(1023);
    for (let i = 0; i < 300; i++) {
      const es = Array.from({ length: 1 + rand(8) }, () => randomExpense(rand));
      const s = summarize(es, people, START);
      expect([...s.people.values()].reduce((n, p) => n + p.balanceMinor, 0)).toBe(0);
      expect(s.totalMinor).toBe(es.reduce((n, e) => n + e.convertedGroupAmountMinor, 0));
    }
  });
});
