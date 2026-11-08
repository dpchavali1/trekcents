import type { ListenerSink } from '../../src/data/listeners';
import { MAX_BACKOFF_MS, startPoller, type CursorStore, type PollApi } from '../../src/data/poller';

const T = { focusedMs: 5_000, idleMs: 30_000 };
const err = (code: string) => Object.assign(new Error(code), { code });
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const tick = async (ms: number) => { await jest.advanceTimersByTimeAsync(ms); await flush(); };
const empty = () => ({ items: [], nextSeq: 0, hasMore: false });

function setup(routes: Record<string, (path: string) => unknown>, active: string[] = ['g1']) {
  const calls: string[] = [];
  const api: PollApi = {
    get: async (path) => {
      calls.push(path);
      const r = routes[path.split('?')[0]];
      if (!r) throw err('not-found');
      const v = r(path);
      if (v instanceof Error) throw v;
      return v;
    },
  };
  const log: string[] = [];
  const sink: ListenerSink = {
    membership: async (g, role, revoked) => { log.push(`membership ${g} ${role} ${revoked}`); },
    activeGroupIds: async () => [...active],
    group: async (g) => { log.push(`group ${g}`); },
    participant: async (g, d) => { log.push(`participant ${g} ${d.participantId}`); },
    category: async (g, d) => { log.push(`category ${g} ${d.categoryId}`); },
    categoryOverride: async (g, d) => { log.push(`override ${g} ${d.overrideId}`); },
    expense: async (d) => { log.push(`expense ${d.expenseId}`); },
    receipt: async (g, d) => { log.push(`receipt ${g} ${d.receiptId}`); },
    receiptRemoved: async (g, id) => { log.push(`receiptRemoved ${g} ${id}`); },
    changed: () => { log.push('changed'); },
    error: (w, e) => { log.push(`error ${w} ${e.code}`); },
  };
  const store = new Map<string, number>();
  const cursors: CursorStore = { get: async (g) => store.get(g) ?? 0, set: async (g, s) => { store.set(g, s); } };
  return { api, sink, cursors, calls, log, store };
}

const mine = [{ groupId: 'g1', role: 'owner', revoked: false }];
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('startPoller', () => {
  test('a provider started in the background waits for foreground before requesting data', async () => {
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': empty });
    const p = startPoller(s.api, s.sink, s.cursors, T, false);
    await flush(); expect(s.calls).toEqual([]);
    p.setActive(true); await flush();
    expect(s.calls).toContain('/v1/me/groups'); p.stop();
  });

  test('reports group freshness only after a fully drained feed and preserves stale state on failures', async () => {
    let failing = false;
    const s = setup({
      '/v1/me/groups': () => mine,
      '/v1/groups/g1/changes': () => failing ? err('network-error') : empty(),
    });
    const events: string[] = [];
    const p = startPoller(s.api, {
      ...s.sink,
      feedCompleted: (id) => events.push(`complete:${id ?? 'list'}`),
      feedFailed: (id) => events.push(`failed:${id ?? 'list'}`),
    }, s.cursors, T);
    await flush();
    expect(events).toEqual(['complete:list', 'complete:g1']);
    failing = true;
    p.poll();
    await flush();
    expect(events.slice(-2)).toEqual(['complete:list', 'failed:g1']);
    expect(events).not.toContain('failed:list'); // a failed group feed does not erase successful membership freshness
    failing = false;
    p.poll();
    await flush();
    expect(events.slice(-2)).toEqual(['complete:list', 'complete:g1']);
    p.stop();
  });

  test('screens are told to reload before a feed is announced fresh, not after the whole pass', async () => {
    let releaseG2: (v: unknown) => void = () => undefined;
    const s = setup({
      '/v1/me/groups': () => [...mine, { groupId: 'g2', role: 'owner', revoked: false }],
      '/v1/groups/g1/changes': () => ({ items: [{ seq: 1, entityType: 'expense', doc: { expenseId: 'e1' } }], nextSeq: 1, hasMore: false }),
      // A slow second group: g1's new balances must already be on screen while this is pending.
      '/v1/groups/g2/changes': () => new Promise((resolve) => { releaseG2 = resolve; }),
    }, ['g1', 'g2']);
    const p = startPoller(s.api, {
      ...s.sink,
      feedCompleted: (id) => s.log.push(`complete:${id ?? 'list'}`),
      feedFailed: (id) => s.log.push(`failed:${id ?? 'list'}`),
    }, s.cursors, T);
    await flush();
    const announced = s.log.filter((x) => x === 'changed' || x.startsWith('complete:'));
    // The new membership list reloads before it is announced; g1's expense reloads before g1 is announced.
    expect(announced).toEqual(['changed', 'complete:list', 'changed', 'complete:g1']);
    releaseG2(empty());
    await flush();
    // Nothing new in g2, so no extra reload.
    expect(s.log.filter((x) => x === 'changed' || x.startsWith('complete:')).slice(4)).toEqual(['complete:g2']);
    p.stop();
  });

  test('a failed membership read marks already followed group balances stale without claiming a new timestamp', async () => {
    let offline = true;
    const s = setup({
      '/v1/me/groups': () => offline ? err('network-error') : mine,
      '/v1/groups/g1/changes': empty,
    });
    const events: string[] = [];
    const p = startPoller(s.api, {
      ...s.sink,
      goneFromServer: async () => undefined,
      feedCompleted: (id) => events.push(`complete:${id ?? 'list'}`),
      feedFailed: (id) => events.push(`failed:${id ?? 'list'}`),
    }, s.cursors, T);
    await flush();
    expect(events).toEqual(['failed:list', 'failed:g1']);
    offline = false;
    p.poll();
    await flush();
    expect(events.slice(-2)).toEqual(['complete:list', 'complete:g1']);
    p.stop();
  });

  test('reports the live member count for non-revoked groups only when the sink wants it', async () => {
    const s = setup({
      '/v1/me/groups': () => [{ groupId: 'g1', role: 'owner', revoked: false, members: 3 }, { groupId: 'g2', role: 'viewer', revoked: true, members: 9 }],
      '/v1/groups/g1/changes': empty,
    });
    const seen: string[] = [];
    const p = startPoller(s.api, { ...s.sink, members: async (g, n) => { seen.push(`${g}:${n}`); } }, s.cursors, T);
    await flush();
    p.stop();
    expect(seen).toEqual(['g1:3']);
  });

  test('applies membership, then the feed in order, then changed; stores the cursor', async () => {
    const s = setup({
      '/v1/me/groups': () => mine,
      '/v1/groups/g1/changes': () => ({ items: [
        { seq: 0, entityType: 'group', doc: {} }, { seq: 1, entityType: 'participant', doc: { participantId: 'pA' } },
        { seq: 2, entityType: 'expense', doc: { expenseId: 'e1' } }, { seq: 3, entityType: 'receipt', removed: true, id: 'r1' },
        { seq: 4, entityType: 'mystery', doc: {} },
      ], nextSeq: 4, hasMore: false }),
    });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    expect(s.log).toEqual(['membership g1 owner false', 'group g1', 'participant g1 pA', 'expense e1', 'receiptRemoved g1 r1', 'changed']);
    expect(s.store.get('g1')).toBe(4);
    p.stop();
  });

  test('routes a request-resolved item to the sink; a sink without the handler (older wiring) ignores it', async () => {
    const doc = { requestId: 'q1', kind: 'EXPENSE_CREATE', expenseId: 'e1', status: 'rejected', resolvedAt: 5 };
    const routes = { '/v1/me/groups': () => mine, '/v1/groups/g1/changes': () => ({ items: [{ seq: 1, entityType: 'request', doc }], nextSeq: 1, hasMore: false }) };
    const s = setup(routes);
    const got: unknown[] = [];
    const p = startPoller(s.api, { ...s.sink, requestResolved: async (g, d) => { got.push([g, d]); } }, s.cursors, T);
    await flush();
    p.stop();
    expect(got).toEqual([['g1', doc]]);
    const s2 = setup(routes);
    const p2 = startPoller(s2.api, s2.sink, s2.cursors, T);
    await flush();
    p2.stop();
    expect(s2.store.get('g1')).toBe(1);
    expect(s2.log.some((l) => l.startsWith('error'))).toBe(false);
  });

  test('pages while hasMore, resuming from the stored cursor', async () => {
    const pages: Record<string, unknown> = {
      '0': { items: [{ seq: 1, entityType: 'expense', doc: { expenseId: 'e1' } }], nextSeq: 1, hasMore: true },
      '1': { items: [{ seq: 2, entityType: 'expense', doc: { expenseId: 'e2' } }], nextSeq: 2, hasMore: false },
    };
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': (path) => pages[path.split('since=')[1]] });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    expect(s.calls.filter((c) => c.includes('changes'))).toEqual(['/v1/groups/g1/changes?since=0', '/v1/groups/g1/changes?since=1']);
    expect(s.log.filter((l) => l.startsWith('expense'))).toEqual(['expense e1', 'expense e2']);
    p.stop();
  });

  test('a group the server no longer lists at all is reported gone, once, and not polled', async () => {
    const active = ['g1', 'g2'];
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': empty }, active);
    const gone: string[] = [];
    const p = startPoller(s.api, { ...s.sink, goneFromServer: async (g) => { gone.push(g); active.splice(active.indexOf(g), 1); } }, s.cursors, T);
    p.setFocus('g1');
    await flush(); await tick(5_000);
    p.stop();
    expect(gone).toEqual(['g2']);
    expect(s.calls.some((c) => c.startsWith('/v1/groups/g2/'))).toBe(false);
    expect(s.log.filter((l) => l === 'changed')).toHaveLength(1);
  });

  test('a group joined while the list was being fetched is not reported gone', async () => {
    const active = ['g1'];
    const s = setup({
      // The join commits on the server after it built this list, and lands on the phone before the reply.
      '/v1/me/groups': () => { active.push('g2'); return mine; },
      '/v1/groups/g1/changes': empty, '/v1/groups/g2/changes': empty,
    }, active);
    const gone: string[] = [];
    const p = startPoller(s.api, { ...s.sink, goneFromServer: async (g) => { gone.push(g); } }, s.cursors, T);
    await flush();
    p.stop();
    expect(gone).toEqual([]);
  });

  test('a failed group list reports nothing gone', async () => {
    const s = setup({ '/v1/me/groups': () => err('unavailable') }, ['g1']);
    const gone: string[] = [];
    const p = startPoller(s.api, { ...s.sink, goneFromServer: async (g) => { gone.push(g); } }, s.cursors, T);
    await flush();
    p.stop();
    expect(gone).toEqual([]);
  });

  test('an unchanged poll does not call changed again; a new revoke does', async () => {
    let row = { ...mine[0] };
    const s = setup({ '/v1/me/groups': () => [row], '/v1/groups/g1/changes': empty });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    p.setFocus('g1');
    await flush(); await tick(5_000);
    expect(s.log.filter((l) => l === 'changed')).toHaveLength(1);
    row = { ...row, revoked: true };
    await tick(5_000);
    expect(s.log.filter((l) => l === 'changed')).toHaveLength(2);
    p.stop();
  });

  test('a revoked feed reports through sink.error and the other groups still poll', async () => {
    const s = setup({
      '/v1/me/groups': () => [...mine, { groupId: 'g2', role: 'viewer', revoked: false }],
      '/v1/groups/g1/changes': () => err('ACCESS_REVOKED'),
      '/v1/groups/g2/changes': () => ({ items: [{ seq: 1, entityType: 'expense', doc: { expenseId: 'x' } }], nextSeq: 1, hasMore: false }),
    }, ['g1', 'g2']);
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    expect(s.log).toContain('error group:g1 ACCESS_REVOKED');
    expect(s.log).toContain('expense x');
    p.stop();
  });

  test('a rejected group feed backs off, other groups still sync, and success restores cadence', async () => {
    let denied = true;
    const s = setup({
      '/v1/me/groups': () => [...mine, { groupId: 'g2', role: 'editor', revoked: false }],
      '/v1/groups/g1/changes': () => denied ? err('ACCESS_REVOKED') : empty(),
      '/v1/groups/g2/changes': empty,
    }, ['g1', 'g2']);
    const p = startPoller(s.api, s.sink, s.cursors, T);
    p.setFocus('g1');
    await flush();
    const feeds = () => s.calls.filter((c) => c.startsWith('/v1/groups/g1/changes')).length;
    const before = feeds();
    expect(before).toBe(2); // initial pass and focus-triggered pass, both rejected
    expect(s.log).toContain('error group:g1 ACCESS_REVOKED');
    expect(s.calls.some((c) => c.startsWith('/v1/groups/g2/changes'))).toBe(true); // isolated failure

    await tick(19_000);
    expect(feeds()).toBe(before); // failed group feed uses backoff, not normal 5-second polling
    denied = false;
    await tick(1_000);
    expect(feeds()).toBe(before + 1);
    const recovered = feeds();
    await tick(5_000);
    expect(feeds()).toBe(recovered + 1); // clean pass restored normal cadence
    p.stop();
  });

  test('network errors retry quietly on the next tick', async () => {
    let up = false;
    const s = setup({ '/v1/me/groups': () => (up ? mine : err('network-error')), '/v1/groups/g1/changes': empty });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    expect(s.log).toEqual([]);
    up = true;
    await tick(30_000);
    expect(s.log).toContain('membership g1 owner false');
    p.stop();
  });

  test('a reported failure backs off (doubling, capped) and a clean pass restores the normal cadence', async () => {
    let up = false;
    const s = setup({ '/v1/me/groups': () => (up ? mine : err('unauthenticated')), '/v1/groups/g1/changes': empty });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    p.setFocus('g1');
    await flush();
    const lists = () => s.calls.filter((c) => c === '/v1/me/groups').length;
    const start = lists();
    expect(start).toBe(2); // the start and the focus change: two failed passes
    await tick(19_000);
    expect(lists()).toBe(start); // 20 s after two failures, not 5 s
    await tick(1_000);
    expect(lists()).toBe(start + 1);
    await tick(39_000);
    expect(lists()).toBe(start + 1); // then 40 s
    await tick(1_000);
    expect(lists()).toBe(start + 2);
    for (let i = 0; i < 12; i++) await tick(MAX_BACKOFF_MS);
    const capped = lists();
    await tick(MAX_BACKOFF_MS);
    expect(lists()).toBe(capped + 1); // never longer than the cap
    up = true;
    await tick(MAX_BACKOFF_MS);
    const ok = lists();
    await tick(5_000);
    expect(lists()).toBe(ok + 1);
    p.stop();
  });

  test('cadence: focused group every 5s (its feed only), every group at the idle rate', async () => {
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': empty, '/v1/groups/g2/changes': empty }, ['g1', 'g2']);
    const p = startPoller(s.api, s.sink, s.cursors, T);
    p.setFocus('g1');
    await flush();
    s.calls.length = 0;
    await tick(5_000);
    expect(s.calls).toEqual(['/v1/me/groups', '/v1/groups/g1/changes?since=0']);
    s.calls.length = 0;
    await tick(30_000);
    expect(s.calls).toContain('/v1/groups/g2/changes?since=0');
    p.stop();
  });

  test.each(['stop', 'background'])('ignores an in-flight feed after %s', async (action) => {
    let release!: (feed: unknown) => void;
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': () => new Promise((r) => { release = r; }) });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    s.log.length = 0;
    if (action === 'stop') p.stop(); else p.setActive(false);
    release({ items: [{ seq: 1, entityType: 'expense', doc: { expenseId: 'private' } }], nextSeq: 1, hasMore: true });
    await flush();
    expect(s.log).toEqual([]);
    expect(s.store.size).toBe(0);
    expect(s.calls.filter((c) => c.includes('changes'))).toHaveLength(1);
    p.stop();
  });

  test('settled waits for a database apply already in flight', async () => {
    let started!: () => void;
    const applying = new Promise<void>((r) => { started = r; });
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': () => ({ items: [{ seq: 1, entityType: 'group', doc: {} }], nextSeq: 1, hasMore: false }) });
    const p = startPoller(s.api, { ...s.sink, group: async () => { started(); await wait; } }, s.cursors, T);
    await applying; p.stop();
    let settled = false;
    const drained = p.settled().then(() => { settled = true; });
    await flush(); expect(settled).toBe(false);
    release(); await drained;
    expect(s.store.size).toBe(0);
  });

  test('ignores membership responses received after stop', async () => {
    let release!: (rows: unknown) => void;
    const s = setup({ '/v1/me/groups': () => new Promise((r) => { release = r; }) });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    p.stop(); release(mine); await flush();
    expect(s.log).toEqual([]);
    expect(s.calls).toEqual(['/v1/me/groups']);
  });

  test('inactive and stopped pollers make no requests; setActive(true) polls right away', async () => {
    const s = setup({ '/v1/me/groups': () => mine, '/v1/groups/g1/changes': empty });
    const p = startPoller(s.api, s.sink, s.cursors, T);
    await flush();
    p.setActive(false);
    s.calls.length = 0;
    await tick(120_000);
    p.poll(); p.refresh();
    await flush();
    expect(s.calls).toEqual([]);
    p.setActive(true);
    await flush();
    expect(s.calls.length).toBeGreaterThan(0);
    p.stop();
    s.calls.length = 0;
    await tick(120_000);
    expect(s.calls).toEqual([]);
  });
});
