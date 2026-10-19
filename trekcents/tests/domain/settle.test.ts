import { allocate, AllocationFailure, payerError, type Expense, type Participant } from '../../src/domain/allocate';
import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { isSettlement, summarize, suggestTransfers, type GroupSummary } from '../../src/domain/settle';
import { isLocalDate, todayIn } from '../../src/domain/dates';
import { day, expense, lateJoin, person, START } from './fixtures';

const shares = (s: GroupSummary) => Object.fromEntries([...s.people].map(([id, t]) => [id, t.shareMinor]));

// Spec 5.2 invariants, checked on every summary these tests produce.
function checkInvariants(expenses: readonly Expense[], participants: readonly Participant[], s: GroupSummary) {
  const live = expenses.filter((e) => !e.deletedAt);
  const people = [...s.people.values()];
  expect(live.reduce((n, e) => n + e.convertedGroupAmountMinor, 0)).toBe(s.totalMinor);
  for (const e of live) {
    expect([...allocate(e, participants, START).values()].reduce((a, b) => a + b, 0)).toBe(e.convertedGroupAmountMinor);
  }
  expect(people.reduce((n, p) => n + p.paidMinor, 0)).toBe(s.totalMinor);
  expect(people.reduce((n, p) => n + p.shareMinor, 0)).toBe(s.totalMinor);
  expect(people.reduce((n, p) => n + p.balanceMinor, 0)).toBe(0);
  const transfers = suggestTransfers(s.people);
  const net = new Map<string, number>();
  for (const t of transfers) {
    expect(t.amountMinor).toBeGreaterThan(0);
    net.set(t.fromParticipantId, (net.get(t.fromParticipantId) ?? 0) + t.amountMinor);
    net.set(t.toParticipantId, (net.get(t.toParticipantId) ?? 0) - t.amountMinor);
  }
  // After paying the suggested transfers everyone is at zero.
  for (const [id, p] of s.people) expect(p.balanceMinor + (net.get(id) ?? 0)).toBe(0);
}

const run = (expenses: Expense[], participants: Participant[]) => {
  const s = summarize(expenses, participants, START);
  checkInvariants(expenses, participants, s);
  return s;
};

test('AT-001: USD 60 dinner paid by A, split with B', () => {
  const s = run([expense(day(1), 6000, 'a')], [person('a'), person('b')]);
  expect(s.totalMinor).toBe(6000);
  expect(shares(s)).toEqual({ a: 3000, b: 3000 });
  expect(suggestTransfers(s.people)).toEqual([{ fromParticipantId: 'b', toParticipantId: 'a', amountMinor: 3000 }]);
});

test('AT-002: 100 minor units across three people', () => {
  const s = run([expense(day(1), 100, 'c')], [person('c'), person('a'), person('b')]);
  // Remainder goes to the lowest ID, regardless of list order.
  expect(shares(s)).toEqual({ a: 34, b: 33, c: 33 });
});

test('AT-003: late-join worked example (spec 5.3)', () => {
  const { participants, expenses } = lateJoin();
  const s = run(expenses, participants);
  expect(s.totalMinor).toBe(850000);
  expect(shares(s)).toEqual({ a: 250000, b: 250000, c: 250000, d: 100000 });
  expect(Object.fromEntries(s.byCategoryMinor)).toEqual({ stay: 300000, food: 350000, travel: 200000 });
});

test('AT-004: Day 3 expense entered after D joined still excludes D', () => {
  const { participants, expenses } = lateJoin();
  const late = expense(day(3), 90000, 'a');
  const s = run([...expenses, late], participants);
  expect([...allocate(late, participants, START).keys()]).toEqual(['a', 'b', 'c']);
  expect(shares(s).d).toBe(100000);
});

test('AT-005: E joining on Day 6 is excluded from Days 1-5 and included on Day 6', () => {
  const { participants, expenses } = lateJoin();
  const withE = [...participants, person('e', day(6))];
  const day6 = expense(day(6), 50000, 'e');
  const s = run([...expenses, day6], withE);
  expect(shares(s)).toEqual({ a: 260000, b: 260000, c: 260000, d: 110000, e: 10000 });
});

test('AT-006: D shares earlier costs: automatic splits recompute, explicit ones do not', () => {
  const { participants, expenses } = lateJoin();
  const explicit = expense(day(2), 60000, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'c'] });
  const all = [...expenses, explicit];
  const retro = participants.map((p) => (p.participantId === 'd' ? { ...p, joiningPolicy: 'RETROACTIVE' as const } : p));
  const before = run(all, participants);
  const after = run(all, retro);
  expect(shares(before)).toEqual({ a: 280000, b: 250000, c: 280000, d: 100000 });
  // Hotel 3000 and Food 1500 now split four ways: A/B/C each 375 less, D +1125.
  expect(shares(after)).toEqual({ a: 242500, b: 212500, c: 242500, d: 212500 });
  expect([...allocate(explicit, retro, START).keys()]).toEqual(['a', 'c']);
});

test('AT-007: payer cannot predate their own join date, even on explicit splits', () => {
  const { participants } = lateJoin();
  expect(payerError(expense(day(3), 1000, 'd'), participants, START)).toEqual({
    code: 'PAYER_BEFORE_JOIN',
    participantId: 'd',
    effectiveFromDate: day(4),
  });
  const explicit = expense(day(3), 1000, 'd', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'd'] });
  expect(payerError(explicit, participants, START)?.code).toBe('PAYER_BEFORE_JOIN');
  expect(payerError(expense(day(4), 1000, 'd'), participants, START)).toBeNull();
  expect(payerError(expense(day(4), 1000, 'zz'), participants, START)?.code).toBe('UNKNOWN_PAYER');
  // A retroactive participant may pay from the group start date.
  const retro = participants.map((p) => (p.participantId === 'd' ? { ...p, joiningPolicy: 'RETROACTIVE' as const } : p));
  expect(payerError(expense(day(1), 1000, 'd'), retro, START)).toBeNull();
});

test('AT-008: explicit A+C split is unchanged when D is added', () => {
  const ac = expense(day(5), 10001, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['c', 'a', 'a'] });
  const before = allocate(ac, [person('a'), person('b'), person('c')], START);
  const after = allocate(ac, [person('a'), person('b'), person('c'), person('d', day(4))], START);
  expect(Object.fromEntries(after)).toEqual(Object.fromEntries(before));
  expect(Object.fromEntries(after)).toEqual({ a: 5001, c: 5000 });
});

test('AT-009: moving Day 5 dinner to Day 3 drops D from it', () => {
  const { participants, expenses } = lateJoin();
  const moved = expenses.map((e, i) => (i === 3 ? { ...e, expenseDate: day(3), payerParticipantId: 'a' } : e));
  const s = run(moved, participants);
  expect(shares(s)).toEqual({ a: 266667, b: 266667, c: 266666, d: 50000 });
});

test('explicit splits reject empty sets and unknown participants', () => {
  const ps = [person('a'), person('b')];
  const empty = expense(day(1), 100, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: [] });
  const ghost = expense(day(1), 100, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'x'] });
  expect(() => allocate(empty, ps, START)).toThrow(AllocationFailure);
  expect(() => allocate(ghost, ps, START)).toThrow('UNKNOWN_PARTICIPANT');
  // A date before the start counts as the start date, so those who joined at the start share it.
  expect(allocate(expense('2026-09-30', 100, 'a'), ps, START)).toEqual(allocate(expense(START, 100, 'a'), ps, START));
});

test('payer outside the split gets credit but no share', () => {
  const s = run(
    [expense(day(1), 9000, 'a', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b', 'c'] })],
    [person('a'), person('b'), person('c')],
  );
  expect(s.people.get('a')).toEqual({ paidMinor: 9000, shareMinor: 0, balanceMinor: 9000 });
});

test('deleted expenses are excluded', () => {
  const s = run([expense(day(1), 500, 'a'), expense(day(1), 700, 'b', { deletedAt: 1 })], [person('a'), person('b')]);
  expect(s.totalMinor).toBe(500);
});

test('transfers are deterministic with ties broken by participant ID', () => {
  const ps = [person('d'), person('c'), person('b'), person('a')];
  const s = run([expense(day(1), 400, 'a'), expense(day(1), 400, 'b')], ps);
  expect(suggestTransfers(s.people)).toEqual([
    { fromParticipantId: 'c', toParticipantId: 'a', amountMinor: 200 },
    { fromParticipantId: 'd', toParticipantId: 'b', amountMinor: 200 },
  ]);
});

test('invariants hold for 500 random groups (seeded)', () => {
  let seed = 42;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let g = 0; g < 500; g++) {
    const ps = Array.from({ length: 1 + rnd(20) }, (_, i) =>
      person('p' + String(i).padStart(2, '0'), day(1 + rnd(5)), rnd(4) ? 'PROSPECTIVE' : 'RETROACTIVE'),
    );
    const es: Expense[] = [];
    for (let k = 0; k < rnd(40); k++) {
      const date = day(1 + rnd(9));
      const payers = ps.filter((p) => !payerError(expense(date, 1, p.participantId), ps, START));
      if (!payers.length) continue;
      const payer = payers[rnd(payers.length)].participantId;
      const explicit = rnd(3) === 0;
      const subset = ps.filter(() => rnd(2)).map((p) => p.participantId);
      es.push(
        expense(date, 1 + rnd(10_000_000), payer,
          explicit && subset.length ? { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: subset } : {}),
      );
    }
    run(es, ps);
  }
});

test('performance: 20 people and 1,000 expenses', () => {
  const ps = Array.from({ length: 20 }, (_, i) => person('p' + String(i).padStart(2, '0'), day(1 + (i % 5))));
  const es = Array.from({ length: 1000 }, (_, i) => expense(day(5 + (i % 20)), 1000 + i, ps[i % 20].participantId));
  const t0 = Date.now();
  const s = summarize(es, ps, START);
  suggestTransfers(s.people);
  // Node, not a phone; the on-device 250 ms budget (spec 11.3) is verified in T13.
  expect(Date.now() - t0).toBeLessThan(250);
  checkInvariants(es, ps, s);
});

test('local dates', () => {
  expect(isLocalDate('2026-02-29')).toBe(false);
  expect(isLocalDate('2028-02-29')).toBe(true);
  expect(isLocalDate('2026-10-8')).toBe(false);
  // 20:00 UTC on Oct 8 is already Oct 9 in India, still Oct 8 in Chicago.
  const now = new Date(Date.UTC(2026, 9, 8, 20, 0));
  expect(todayIn('Asia/Kolkata', now)).toBe('2026-10-09');
  expect(todayIn('America/Chicago', now)).toBe('2026-10-08');
});

describe('repayments (settlement entries)', () => {
  const ppl = () => [person('a'), person('b'), person('c')];
  const repay = (from: string, to: string, minor: number, more: Partial<Expense> = {}) =>
    expense(day(2), minor, from, { categoryId: SETTLEMENT_CATEGORY, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: [to], ...more });

  test('a repayment moves the payer toward even and the payee away, and nets to zero', () => {
    const base = [expense(day(1), 9000, 'a')]; // a paid 9000 for a, b, c: b and c owe 3000 each
    const before = summarize(base, ppl(), START);
    expect(before.people.get('b')!.balanceMinor).toBe(-3000);
    const withRepay = [...base, repay('b', 'a', 3000)];
    const s = summarize(withRepay, ppl(), START);
    expect(s.people.get('b')!.balanceMinor).toBe(0);
    expect(s.people.get('a')!.balanceMinor).toBe(3000);
    expect([...s.people.values()].reduce((n, p) => n + p.balanceMinor, 0)).toBe(0);
    expect(suggestTransfers(s.people)).toEqual([{ fromParticipantId: 'c', toParticipantId: 'a', amountMinor: 3000 }]);
  });

  test('a repayment is not spending: it leaves the total, categories, days, paid and share alone', () => {
    const base = [expense(day(1), 9000, 'a', { categoryId: 'food' })];
    const s = summarize([...base, repay('b', 'a', 3000)], ppl(), START);
    const plain = summarize(base, ppl(), START);
    expect(s.totalMinor).toBe(9000);
    expect(s.byCategoryMinor).toEqual(plain.byCategoryMinor);
    expect(s.byDateMinor).toEqual(plain.byDateMinor);
    expect(s.people.get('b')!.paidMinor).toBe(0);
    expect(s.people.get('a')!.shareMinor).toBe(plain.people.get('a')!.shareMinor);
  });

  test('paying everything suggested leaves everyone even', () => {
    const base = [expense(day(1), 9000, 'a')];
    const s0 = summarize(base, ppl(), START);
    const paid = suggestTransfers(s0.people).map((t) => repay(t.fromParticipantId, t.toParticipantId, t.amountMinor));
    const s = summarize([...base, ...paid], ppl(), START);
    expect([...s.people.values()].map((p) => p.balanceMinor)).toEqual([0, 0, 0]);
    expect(suggestTransfers(s.people)).toEqual([]);
  });

  test('an overpayment flips the direction and still nets to zero', () => {
    const s = summarize([expense(day(1), 9000, 'a'), repay('b', 'a', 5000)], ppl(), START);
    expect(s.people.get('b')!.balanceMinor).toBe(2000);
    expect([...s.people.values()].reduce((n, p) => n + p.balanceMinor, 0)).toBe(0);
    expect(suggestTransfers(s.people)).toContainEqual({ fromParticipantId: 'c', toParticipantId: 'b', amountMinor: 2000 });
  });

  test('a deleted repayment no longer counts', () => {
    const base = [expense(day(1), 9000, 'a')];
    const s = summarize([...base, repay('b', 'a', 3000, { deletedAt: 1 })], ppl(), START);
    expect(s.people.get('b')!.balanceMinor).toBe(-3000);
  });

  test('a repayment to someone unknown is rejected', () => {
    expect(() => summarize([repay('b', 'zz', 100)], ppl(), START)).toThrow();
  });

  test('isSettlement recognises only the settlement category', () => {
    expect(isSettlement(repay('b', 'a', 1))).toBe(true);
    expect(isSettlement(expense(day(1), 1, 'a', { categoryId: 'food' }))).toBe(false);
  });
});

describe('fail closed on expenses from a newer app (UNSUPPORTED_SHAPE)', () => {
  const people = [person('a'), person('b')];
  const failsClosed = (e: object) => {
    try { summarize([e as Expense], people, START); } catch (err) {
      return err instanceof AllocationFailure && err.detail.code === 'UNSUPPORTED_SHAPE' && err.detail.expenseId === (e as Expense).expenseId;
    }
    return false;
  };

  test('an unknown split mode is refused, not read as an equal split', () => {
    expect(failsClosed(expense(day(1), 900, 'a', { splitMode: 'FUTURE' as Expense['splitMode'] }))).toBe(true);
    expect(failsClosed(expense(day(1), 900, 'a', { splitMode: 'EXACT' }))).toBe(true); // a share mode with no shares
    expect(failsClosed(expense(day(1), 900, 'a', { splitMode: undefined as unknown as Expense['splitMode'] }))).toBe(true);
  });

  test('newer split or payer fields are refused even with a known mode, repayments included', () => {
    expect(failsClosed({ ...expense(day(1), 900, 'a'), splitShares: [{ participantId: 'a', value: 900 }] })).toBe(true);
    expect(failsClosed({ ...expense(day(1), 900, 'a'), payerContributions: { a: 900 } })).toBe(true);
    expect(failsClosed({
      ...expense(day(1), 900, 'a', { categoryId: SETTLEMENT_CATEGORY, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b'] }),
      splitMode: 'SOMETHING_NEW',
    })).toBe(true);
  });

  test('today\'s shapes, and empty newer fields, still add up; deleted newer expenses are ignored', () => {
    const ok = summarize([
      { ...expense(day(1), 900, 'a'), splitShares: null } as Expense,
      expense(day(1), 400, 'b', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] }),
      expense(day(1), 900, 'a', { splitMode: 'EXACT' as Expense['splitMode'], deletedAt: 1 }),
    ], people, START);
    expect(ok.totalMinor).toBe(1300);
  });
});
