import { describe, expect, it } from 'vitest';
import { buildDashboard, filterExpenses, liveExpenses, NO_FILTERS } from '../src/groups/dashboard';
import { GroupStore, type FetchPage } from '../src/groups/store';

const COUNT = 1000;
// 100 ms is the target on a normal machine; CI runners are slower and noisier, so they get a looser ceiling.
const BUDGET_MS = process.env.CI ? 400 : 100;

const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const expense = (n: number) => ({
  expenseId: `e${String(n).padStart(4, '0')}`, description: `Item ${n}`, expenseDate: `2026-0${1 + (n % 9)}-${String(1 + (n % 28)).padStart(2, '0')}`, payerParticipantId: n % 2 ? 'a' : 'b',
  splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000 + n, originalAmountMinor: 1000 + n, originalCurrencyCode: 'INR', categoryId: n % 3 ? 'food' : 'travel', revision: 1,
  ...(n % 4 === 0 ? { receiptId: `r${n}` } : {}),
});

async function bigSnapshot() {
  const all = [{ entityType: 'group', doc: { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingStartDate: '2026-01-01' } },
    { entityType: 'participant', doc: person('a', 'u1') }, { entityType: 'participant', doc: person('b') },
    ...Array.from({ length: COUNT }, (_, i) => ({ entityType: 'expense', doc: expense(i) }))].map((x, i) => ({ ...x, seq: i + 1 }));
  const feed = (async (_g: string, since: number, limit: number) => {
    const items = all.filter((x) => x.seq > since).slice(0, limit);
    const nextSeq = items.length ? items[items.length - 1].seq : since;
    return { items, nextSeq, hasMore: nextSeq < all.length };
  }) as FetchPage;
  const store = new GroupStore('g-perf', feed);
  await store.sync();
  return store.getSnapshot();
}

/** Median of a few runs, after one warm-up, so a single GC pause does not fail the build. */
function timeMs(fn: () => void, runs = 5) {
  fn();
  const samples = Array.from({ length: runs }, () => { const t0 = performance.now(); fn(); return performance.now() - t0; }).sort((a, b) => a - b);
  return samples[Math.floor(runs / 2)];
}

describe(`${COUNT.toLocaleString('en')}-expense group`, () => {
  it('searches, filters and builds the dashboard within budget', async () => {
    const snap = await bigSnapshot();
    expect(liveExpenses(snap)).toHaveLength(COUNT);
    const search = timeMs(() => { expect(filterExpenses(liveExpenses(snap), { ...NO_FILTERS, text: 'item 99' }).length).toBeGreaterThan(0); });
    const combined = timeMs(() => { filterExpenses(liveExpenses(snap), { ...NO_FILTERS, categoryId: 'food', payerId: 'a', minAmount: '10.50' }); });
    const dash = timeMs(() => { buildDashboard(snap, 'u1'); });
    expect(search, `search ${search.toFixed(1)} ms`).toBeLessThan(BUDGET_MS);
    expect(combined, `combined filters ${combined.toFixed(1)} ms`).toBeLessThan(BUDGET_MS);
    expect(dash, `dashboard ${dash.toFixed(1)} ms`).toBeLessThan(BUDGET_MS);
  });
});
