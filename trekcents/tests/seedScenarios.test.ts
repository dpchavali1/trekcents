import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY } from '../src/domain/categories';
import { parseCreateExpense } from '../src/domain/expenseCommands';
import { summarize } from '../src/domain/settle';
import { buildPlans, expectedBalances, personId, replay, shiftDate, type Plan } from '../src/domain/seedScenarios';

const now = Date.UTC(2026, 9, 15, 9, 0); // 2026-10-15 in both Kolkata and Tokyo
const opts = { runId: 'srun1', now, stamp: '2026-10-15 14:32', extraGroups: ['jpy', 'approval'] as ('jpy' | 'approval')[] };
const plans = buildPlans(opts);
const byKey = (k: Plan['key']) => plans.find((p) => p.key === k)!;
const main = byKey('main');
const P = (k: string) => personId('srun1', k);
const expense = (p: Plan, id: string) => {
  const s = p.steps.find((x) => x.id === id);
  if (s?.t !== 'expense' && s?.t !== 'update') throw new Error(`no expense step ${id}`);
  return s.fields;
};

describe('seed plan', () => {
  it('builds the main group and one group per extra', () => {
    expect(plans.map((p) => p.key)).toEqual(['main', 'jpy', 'approval']);
    expect(buildPlans({ ...opts, extraGroups: [] }).map((p) => p.key)).toEqual(['main']);
    expect(main.name).toBe('QA Seed 2026-10-15 14:32');
    expect(byKey('jpy').currency).toBe('JPY');
    expect(plans.every((p) => p.name.length <= 60)).toBe(true);
  });

  it('sends only commands the server parsers accept, and the domain checks find no problem', () => {
    for (const p of plans) {
      expect(replay(p).problems).toEqual([]);
      for (const s of p.steps) {
        if (s.t === 'expense' || s.t === 'update') {
          expect(() => parseCreateExpense({ operationId: 'op', groupId: p.groupId, expense: s.fields })).not.toThrow();
        }
      }
    }
  });

  it('uses unique ids and labels every expense with its scenario', () => {
    const ids = plans.flatMap((p) => p.steps.map((s) => `${p.key}/${s.id}`));
    expect(new Set(ids).size).toBe(ids.length);
    const expenseIds = plans.flatMap((p) => p.steps.flatMap((s) => (s.t === 'expense' ? [s.fields.expenseId] : [])));
    expect(new Set(expenseIds).size).toBe(expenseIds.length);
    for (const p of plans) for (const s of p.steps) if (s.t === 'expense' || s.t === 'update') expect(s.fields.description).toMatch(/^\[QA\]/);
  });

  it('flags the steps that need a server feature', () => {
    const flagged = (f: string) => main.steps.filter((s) => s.feature === f).map((s) => s.id);
    expect(flagged('advancedSplits')).toEqual(expect.arrayContaining(['exact', 'percent', 'weighted', 'multi-payer', 'itemized']));
    expect(flagged('recurringExpenses')).toEqual(['rec-due', 'rec-skipped']);
    expect(flagged('settlementRequests')).toEqual(['request']);
    expect(main.steps.find((s) => s.id === 'equal-all')?.feature).toBeUndefined();
  });

  it('covers the requested edge cases', () => {
    expect(expense(main, 'round-3').originalAmountMinor).toBe(10000);
    expect(expense(main, 'foreign')).toMatchObject({ originalCurrencyCode: 'USD', rateToGroupCurrency: '83.25', convertedGroupAmountMinor: 378788 });
    expect(expense(main, 'multi-payer').payerContributions).toHaveLength(2);
    expect(expense(main, 'long').description).toHaveLength(100);
    expect(expense(main, 'repay-1').categoryId).toBe(SETTLEMENT_CATEGORY);
    expect(main.steps.filter((s) => s.id.startsWith('cat-'))).toHaveLength(BUILT_IN_CATEGORIES.length);
    expect(expense(main, 'backdated').expenseDate < expense(main, 'future').expenseDate).toBe(true);
    expect(expense(main, 'future').expenseDate > main.today).toBe(true);
    expect(main.steps.some((s) => s.t === 'update')).toBe(true);
    expect(main.steps.some((s) => s.t === 'delete')).toBe(true);
    expect(expense(byKey('jpy'), 'equal').originalCurrencyExponent).toBe(0);
    expect(byKey('approval').steps.at(-1)).toMatchObject({ t: 'approval', enabled: true });
  });

  it('itemized receipt shares add up to the bill total', () => {
    const e = expense(main, 'itemized');
    const sum = (e.splitShares ?? []).reduce((s, x) => s + (x.value as number), 0);
    expect(sum).toBe(e.originalAmountMinor);
    expect(e.originalAmountMinor).toBe(113000 + 5650 + 5000);
  });
});

describe('expected balances', () => {
  it('match the domain summary and add up to zero', () => {
    for (const p of plans) {
      const b = expectedBalances(p);
      expect(b.rows.reduce((s, r) => s + r.balanceMinor, 0)).toBe(0);
      expect(b.rows.map((r) => r.key)).toEqual(p.people.map((x) => x.key));
      const r = replay(p);
      const direct = summarize(r.expenses, r.participants, p.startDate);
      expect(b.totalMinor).toBe(direct.totalMinor);
    }
  });

  it('splits Rs 100 among 3 as 33.34 / 33.33 / 33.33', () => {
    const r = replay(main);
    const e = r.expenses.find((x) => x.expenseId === expense(main, 'round-3').expenseId)!;
    const only = summarize([e], r.participants, main.startDate);
    const shares = [P('you'), P('asha'), P('ravi')].map((id) => only.people.get(id)!.shareMinor).sort();
    expect(shares).toEqual([3333, 3333, 3334]);
  });

  it('keeps the late joiner out of earlier automatic expenses and the leaver out of later ones', () => {
    const r = replay(main);
    const share = (id: string, who: string) => summarize([r.expenses.find((x) => x.expenseId === expense(main, id).expenseId)!], r.participants, main.startDate).people.get(P(who))!.shareMinor;
    expect(share('before-larry', 'larry')).toBe(0);
    expect(share('after-larry', 'larry')).toBeGreaterThan(0);
    expect(share('gita-last', 'gita')).toBeGreaterThan(0);
    expect(share('after-gita', 'gita')).toBe(0);
    expect(r.participants.find((p) => p.participantId === P('gita'))?.leftDate).toBe(main.today);
  });

  it('leaves out deleted expenses, applies the edit, and ignores skipped steps', () => {
    expect(replay(main).expenses.find((e) => e.expenseId === expense(main, 'deleted').expenseId)?.deletedAt).toBeTruthy();
    expect(replay(main).expenses.find((e) => e.expenseId === expense(main, 'edited').expenseId)?.originalAmountMinor).toBe(45000);
    const full = expectedBalances(main);
    const without = expectedBalances(main, new Set(['exact', 'percent', 'weighted', 'multi-payer', 'itemized']));
    expect(without.totalMinor).toBeLessThan(full.totalMinor);
    expect(without.rows.reduce((s, r) => s + r.balanceMinor, 0)).toBe(0);
  });

  it('counts repayments in balances but not in spending', () => {
    const noRepay = expectedBalances(main, new Set(['repay-1', 'repay-2']));
    const full = expectedBalances(main);
    expect(full.totalMinor).toBe(noRepay.totalMinor);
    expect(full.rows.find((r) => r.key === 'asha')!.settledMinor).toBe(30000);
    expect(full.rows.find((r) => r.key === 'zoe')!.settledMinor).toBe(15000);
  });
});

describe('shiftDate', () => {
  it('moves across month and year ends', () => {
    expect(shiftDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
  });
});
