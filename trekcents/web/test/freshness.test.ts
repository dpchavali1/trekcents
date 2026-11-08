// The group's freshness timestamp is the time a complete feed drain succeeded, not a request attempt.
// Keep snapshots stable on empty polls so dashboards do not re-render every five seconds.
import { afterEach, expect, it, vi } from 'vitest';
import { GroupStore, type FetchPage } from '../src/groups/store';

afterEach(() => vi.useRealTimers());

it('keeps the last successful sync through a failed refresh and advances it only on recovery', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-08T18:00:00Z'));
  let offline = false;
  const fetch: FetchPage = async (_id, since) => {
    if (offline) throw { status: 503, code: 'unavailable' };
    return { items: [], nextSeq: since, hasMore: false };
  };
  const store = new GroupStore('freshness-test', fetch);
  await store.sync();
  const firstAt = Date.now();
  expect(store.getSnapshot().status).toBe('COMPLETE');
  expect(store.lastCompletedAt).toBe(firstAt);

  vi.setSystemTime(new Date('2026-11-08T18:05:00Z'));
  offline = true;
  await expect(store.sync()).rejects.toMatchObject({ status: 503 });
  expect(store.getSnapshot().status).toBe('OFFLINE_STALE');
  expect(store.lastCompletedAt).toBe(firstAt);
  expect(store.getSnapshot().completedAt).toBe(firstAt);

  vi.setSystemTime(new Date('2026-11-08T18:07:00Z'));
  offline = false;
  await store.sync();
  expect(store.getSnapshot().status).toBe('COMPLETE');
  expect(store.lastCompletedAt).toBe(Date.now());
});

it('successful unchanged polls do not invalidate the dashboard snapshot', async () => {
  let calls = 0;
  const fetch: FetchPage = async (_id, since) => {
    calls++;
    return { items: [], nextSeq: since, hasMore: false };
  };
  const store = new GroupStore('stable-snapshot', fetch);
  await store.sync();
  const firstSnapshot = store.getSnapshot();
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);
  await store.sync();
  expect(calls).toBe(2);
  expect(store.getSnapshot()).toBe(firstSnapshot);
  expect(listener).not.toHaveBeenCalled();
  unsubscribe();
});
