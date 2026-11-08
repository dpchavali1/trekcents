// Review 11-07 #6 and #7: empty polls keep the snapshot, hydration is bounded and cancellable, idle stores are evicted.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedItem, FeedPage } from '../../src/domain/apiContract';
import { clearStores, getStore, GroupStore, MAX_IDLE_STORES, type FetchPage } from '../src/groups/store';
import { mapLimit } from '../src/groups/pool';

afterEach(() => { clearStores(); vi.useRealTimers(); });

const group = { entityType: 'group', doc: { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingStartDate: '2026-01-01', revision: 1 } } as FeedItem;
const expense = (id: string, revision = 1) => ({ entityType: 'expense', doc: { expenseId: id, convertedGroupAmountMinor: 100, revision } }) as FeedItem;
const category = (id: string) => ({ entityType: 'category', doc: { categoryId: id, label: id, revision: 1 } }) as FeedItem;

/** A feed whose next page is whatever the test queued; an empty queue answers with no changes. */
function queued(first: FeedItem[]) {
  const pages: FeedItem[][] = [first];
  let seq = 0;
  const fetch: FetchPage = async () => {
    const items = pages.shift() ?? [];
    seq += items.length;
    return { items, nextSeq: seq, hasMore: false } as FeedPage;
  };
  return { fetch, push: (items: FeedItem[]) => pages.push(items) };
}

describe('empty polls (#6)', () => {
  it('two empty syncs do not notify and keep every array reference', async () => {
    const store = new GroupStore('g', queued([group, expense('e1'), category('c1')]).fetch);
    await store.sync();
    const before = store.getSnapshot();
    expect(before.status).toBe('COMPLETE');
    const changed = vi.fn();
    store.subscribe(changed);
    await store.sync();
    await store.sync();
    expect(changed).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toBe(before);
    expect(store.getSnapshot().expenses).toBe(before.expenses);
  });

  it('a real change notifies and replaces only the collection that changed', async () => {
    const feed = queued([group, expense('e1'), category('c1')]);
    const store = new GroupStore('g', feed.fetch);
    await store.sync();
    const before = store.getSnapshot();
    const changed = vi.fn();
    store.subscribe(changed);
    feed.push([expense('e1', 2)]);
    await store.sync();
    expect(changed).toHaveBeenCalledOnce();
    const after = store.getSnapshot();
    expect(after).not.toBe(before);
    expect(after.expenses).not.toBe(before.expenses);
    expect(after.expenses[0].revision).toBe(2);
    expect(after.categories).toBe(before.categories);
    expect(after.participants).toBe(before.participants);
  });

  it('an older replayed revision is not a change', async () => {
    const feed = queued([group, expense('e1', 3)]);
    const store = new GroupStore('g', feed.fetch);
    await store.sync();
    const before = store.getSnapshot();
    feed.push([expense('e1', 2)]);
    await store.sync();
    expect(store.getSnapshot()).toBe(before);
  });

  it('keeps last contact current without republishing, and a failure shows the latest successful contact', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000);
    let fail = false;
    const store = new GroupStore('g', async (_g, since) => { if (fail) throw { status: 0 }; return { items: since === 0 ? [group] : [], nextSeq: 1, hasMore: false } as FeedPage; });
    await store.sync();
    expect(store.getSnapshot().completedAt).toBe(1_000);
    vi.setSystemTime(5_000);
    await store.sync(); // empty
    expect(store.getSnapshot().completedAt).toBe(1_000); // financial identity unchanged
    expect(store.lastCompletedAt).toBe(5_000);
    fail = true;
    await expect(store.sync()).rejects.toBeTruthy();
    expect(store.getSnapshot().status).toBe('OFFLINE_STALE');
    expect(store.getSnapshot().completedAt).toBe(5_000);
  });
});

describe('bounded, cancellable hydration (#7)', () => {
  it('mapLimit never runs more than the limit at once and keeps order', async () => {
    let active = 0, peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      active++; peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      return n * 2;
    });
    expect(peak).toBe(4);
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18]);
  });

  it('mapLimit stops starting work once aborted', async () => {
    const ctl = new AbortController();
    const started: number[] = [];
    const run = mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => { started.push(n); if (n === 2) ctl.abort(); await Promise.resolve(); return n; }, ctl.signal);
    await expect(run).rejects.toBeTruthy();
    expect(started).toEqual([1, 2]);
  });

  it('an aborted sync signal stops hydration downloads', async () => {
    const ctl = new AbortController();
    const seen: AbortSignal[] = [];
    let calls = 0;
    const store = new GroupStore('g', (_g, since, _l, signal) => {
      calls++; seen.push(signal!);
      if (since === 0) return Promise.resolve({ items: [group], nextSeq: 1, hasMore: true } as FeedPage);
      return new Promise<FeedPage>((_r, reject) => signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    });
    const pending = store.sync(ctl.signal);
    await vi.waitFor(() => expect(calls).toBe(2));
    ctl.abort();
    await expect(pending).rejects.toBeTruthy();
    expect(seen[1].aborted).toBe(true);
    expect(calls).toBe(2);
    expect(store.getSnapshot().status).toBe('PARTIAL'); // not turned into an error by the cancellation
  });

  it('a sync without a signal keeps a shared run alive when the other caller aborts', async () => {
    const ctl = new AbortController();
    let release!: () => void;
    const store = new GroupStore('g', (_g, _s, _l, signal) => new Promise<FeedPage>((resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      release = () => resolve({ items: [group], nextSeq: 1, hasMore: false } as FeedPage);
    }));
    const a = store.sync(ctl.signal);
    const b = store.sync();
    ctl.abort();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await Promise.all([a, b]);
    expect(store.getSnapshot().status).toBe('COMPLETE');
  });
});

describe('store eviction (#7)', () => {
  const empty: FetchPage = async () => ({ items: [], nextSeq: 0, hasMore: false }) as FeedPage;

  it('evicts the least recently used idle stores and keeps subscribed ones', () => {
    const first = getStore('u', 'g0', empty);
    const unsubscribe = first.subscribe(() => {});
    const second = getStore('u', 'g1', empty);
    for (let i = 2; i < MAX_IDLE_STORES + 5; i++) getStore('u', `g${i}`, empty);
    expect(getStore('u', 'g0', empty)).toBe(first); // subscribed: kept
    expect(getStore('u', 'g1', empty)).not.toBe(second); // idle and oldest: evicted, a fresh one is made
    unsubscribe();
  });

  it('keeps a store whose sync is still running', async () => {
    let release!: () => void;
    const slow: FetchPage = () => new Promise((r) => { release = () => r({ items: [group], nextSeq: 1, hasMore: false } as FeedPage); });
    const busy = getStore('u', 'busy', slow);
    const pending = busy.sync();
    for (let i = 0; i < MAX_IDLE_STORES + 5; i++) getStore('u', `x${i}`, empty);
    expect(getStore('u', 'busy', slow)).toBe(busy);
    release();
    await pending;
    expect(busy.getSnapshot().status).toBe('COMPLETE');
  });
});
