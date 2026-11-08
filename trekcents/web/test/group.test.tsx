import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { buildDashboard, filterExpenses, visibleRange, NO_FILTERS } from '../src/groups/dashboard';
import { GroupStore, type FetchPage } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';
import { participantLabels } from '../../src/domain/participantLabels';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });

const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const expense = (n: number) => ({
  expenseId: `e${String(n).padStart(4, '0')}`, description: `Item ${n}`, expenseDate: '2026-02-01', payerParticipantId: n % 2 ? 'a' : 'b', splitMode: 'AUTO_ELIGIBLE',
  convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', categoryId: 'food', revision: 1,
});
/** A fake feed serving `all` in pages of `limit`, with the group doc first and seq = index + 1. */
function feedOf(count: number, people = [person('a', 'u1'), person('b')]): FetchPage & { calls: number[] } {
  const all = [{ entityType: 'group', doc: grp }, ...people.map((doc) => ({ entityType: 'participant', doc })), ...Array.from({ length: count }, (_, i) => ({ entityType: 'expense', doc: expense(i) }))]
    .map((x, i) => ({ ...x, seq: i + 1 }));
  const calls: number[] = [];
  const f = (async (_g: string, since: number, limit: number) => {
    calls.push(since);
    const items = all.filter((x) => x.seq > since).slice(0, limit);
    const nextSeq = items.length ? items[items.length - 1].seq : since;
    return { items, nextSeq, hasMore: nextSeq < all.length };
  }) as FetchPage & { calls: number[] };
  f.calls = calls;
  return f;
}

describe('GroupStore hydration', () => {
  it('loads a 1,000-expense group in 6 pages and is COMPLETE only at hasMore=false', async () => {
    const f = feedOf(1000);
    const store = new GroupStore('g1', f);
    const seen: string[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().status));
    await store.sync();
    expect(f.calls.length).toBe(6); // 1,003 entities / 200
    expect(seen.slice(0, -1).every((s) => s === 'PARTIAL')).toBe(true);
    expect(store.getSnapshot().status).toBe('COMPLETE');
    expect(store.getSnapshot().expenses).toHaveLength(1000);
  });

  it('drops private data and ignores an in-flight response after logout disposal', async () => {
    const f = feedOf(5);
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });
    const store = new GroupStore('g-private', async (g, s, l) => { await wait; return f(g, s, l); });
    const pending = store.sync(); store.dispose(); release(); await pending;
    expect(store.getSnapshot()).toMatchObject({ group: null, participants: [], expenses: [] });
    await store.sync();
    expect(f.calls).toHaveLength(1);
  });

  it('reports an initial error and can recover on retry', async () => {
    const f = feedOf(5);
    let fail = true;
    const store = new GroupStore('g-error', async (g, s, l) => { if (fail) throw { status: 503 }; return f(g, s, l); });
    await expect(store.sync()).rejects.toBeTruthy();
    expect(store.getSnapshot().status).toBe('ERROR');
    fail = false; await store.sync();
    expect(store.getSnapshot().status).toBe('COMPLETE');
    expect(store.getSnapshot().expenses).toHaveLength(5);
  });

  it('shows no totals while PARTIAL', async () => {
    const f = feedOf(500);
    let n = 0;
    const store = new GroupStore('g1', async (g, s, l) => { if (++n === 3) throw { status: 0, code: 'network-error' }; return f(g, s, l); });
    await expect(store.sync()).rejects.toBeTruthy();
    const snap = store.getSnapshot();
    expect(snap.status).toBe('PARTIAL');
    expect(buildDashboard(snap, 'u1')).toBeNull();
    await store.sync(); // resumes from the cursor and completes
    expect(store.getSnapshot().status).toBe('COMPLETE');
    expect(store.getSnapshot().expenses).toHaveLength(500);
  });

  it('goes OFFLINE_STALE after a failed poll, keeping the data', async () => {
    const f = feedOf(5);
    let fail = false;
    const store = new GroupStore('g1', async (g, s, l) => { if (fail) throw { status: 0, code: 'network-error' }; return f(g, s, l); });
    await store.sync();
    fail = true;
    await expect(store.sync()).rejects.toBeTruthy();
    expect(store.getSnapshot().status).toBe('OFFLINE_STALE');
    expect(store.getSnapshot().expenses).toHaveLength(5);
  });

  it('a 403 clears the group and reports REVOKED', async () => {
    const f = feedOf(3);
    let revoke = false;
    const store = new GroupStore('g1', async (g, s, l) => { if (revoke) throw { status: 403, code: 'FORBIDDEN' }; return f(g, s, l); });
    await store.sync();
    revoke = true;
    await store.sync();
    expect(store.getSnapshot()).toMatchObject({ status: 'REVOKED', group: null, expenses: [] });
  });

  it('rehydrates from 0 when the cursor goes backwards, and never lets an older revision win', async () => {
    const f = feedOf(3);
    let n = 0;
    const store = new GroupStore('g1', async (g, s, l) => { if (++n === 2) return { items: [], nextSeq: 0, hasMore: false }; return f(g, s, l); });
    await store.sync();
    await store.sync(); // second call sees nextSeq 0 < cursor
    expect(store.getSnapshot().status).toBe('COMPLETE');
    expect(store.getSnapshot().expenses).toHaveLength(3);
    const old = { ...expense(0), revision: 0, description: 'stale' };
    const s2 = new GroupStore('g1', async () => ({ items: [{ seq: 1, entityType: 'expense', doc: { ...expense(0), revision: 2, description: 'new' } }, { seq: 2, entityType: 'expense', doc: old }, { seq: 3, entityType: 'group', doc: grp }], nextSeq: 3, hasMore: false }));
    await s2.sync();
    expect(s2.getSnapshot().expenses[0].description).toBe('new');
  });
});

describe('dashboard', () => {
  const complete = async (count: number, people?: ReturnType<typeof person>[]) => { const s = new GroupStore('g', feedOf(count, people)); await s.sync(); return s.getSnapshot(); };

  it('computes total, your position and settlement from the shared domain', async () => {
    const d = await complete(4); // a pays 2, b pays 2 -> square
    expect(d).toBeTruthy();
    const dash = buildDashboard(d, 'u1');
    expect(dash).not.toBe('ERROR');
    if (dash && dash !== 'ERROR') {
      expect(dash.totalMinor).toBe(4000);
      expect(dash.you).toMatchObject({ paidMinor: 2000, shareMinor: 2000, balanceMinor: 0 });
      expect(dash.categories).toEqual([{ categoryId: 'food', label: 'Food & drinks', minor: 4000 }]);
    }
    const lopsided = await complete(3); // b pays 2, a pays 1
    const x = buildDashboard(lopsided, 'u1');
    if (x && x !== 'ERROR') expect(x.transfers).toEqual([{ fromParticipantId: 'a', toParticipantId: 'b', amountMinor: 500 }]);
  });

  it('an unlinked account sees no balance', async () => {
    const d = await complete(3);
    const dash = buildDashboard(d, 'someone-else');
    expect(dash).not.toBeNull();
    if (dash && dash !== 'ERROR') expect(dash.you).toBeNull();
  });

  it('filters and windows', async () => {
    const d = await complete(10);
    expect(filterExpenses(d.expenses, { ...NO_FILTERS, text: 'item 7' })).toHaveLength(1);
    expect(filterExpenses(d.expenses, { ...NO_FILTERS, payerId: 'a' })).toHaveLength(5);
    expect(filterExpenses(d.expenses, { ...NO_FILTERS, categoryId: 'travel' })).toHaveLength(0);
    expect(visibleRange(1000, 0, 480, 64)).toEqual({ start: 0, end: 13 });
    expect(visibleRange(1000, 6400, 480, 64).start).toBe(95);
  });
});

describe('Group page', () => {
  beforeEach(() => setLanguage('en'));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  function mount(count: number, uid = 'u1', role?: string, people?: ReturnType<typeof person>[]) {
    const f = feedOf(count, people);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return ok({ uid, email: 'a@b.co', csrfToken: 'tok' });
      if (role && url === '/api/v1/me/groups') return ok([{ groupId: 'g-' + uid + count, role, revoked: false, members: 2 }]);
      const m = /changes\?since=(\d+)&limit=(\d+)/.exec(url);
      if (m) return ok(await f('g-' + uid + count, Number(m[1]), Number(m[2])));
      return json(404, {});
    }));
    window.location.hash = '#expenses';
    return render(<SessionProvider><RouterProvider router={createTestRouter(`/groups/g-${uid}${count}`)} /></SessionProvider>);
  }

  it('mounts only the first page of 1,000 expenses and shows the dashboard', async () => {
    mount(1000, 'u-big');
    expect((await screen.findAllByText('₹10,000.00', {}, { timeout: 5000 })).length).toBeGreaterThan(0); // group total, only once COMPLETE
    const list = screen.getByRole('region', { name: 'Expense list' });
    expect(within(list).getAllByRole('listitem').length).toBeLessThan(30);
    expect(screen.getByText('1000 expenses')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Search by name or amount'), { target: { value: 'Item 999' } });
    await waitFor(() => expect(screen.getByText('1 expense')).toBeInTheDocument());    // Every item costs 10.00, so a number searches the amount, not just "Item 10".
    fireEvent.change(screen.getByLabelText('Search by name or amount'), { target: { value: '10' } });
    await waitFor(() => expect(screen.getByText('1000 expenses')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'receipt' } });
    await waitFor(() => expect(screen.getByText('0 expenses')).toBeInTheDocument());
  });

  it('quick filter chips toggle, and the filters come back after a remount in the same session', async () => {
    sessionStorage.clear();
    const first = mount(3, 'u-chip');
    const chip = await screen.findByRole('button', { name: 'With receipt' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip);
    await waitFor(() => expect(screen.getByText('0 expenses')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'With receipt' })).toHaveAttribute('aria-pressed', 'true');
    first.unmount();
    mount(3, 'u-chip');
    await waitFor(() => expect(screen.getByRole('button', { name: 'With receipt' })).toHaveAttribute('aria-pressed', 'true'));
    fireEvent.click(screen.getByRole('button', { name: 'With receipt' }));
    await waitFor(() => expect(screen.getByText('3 expenses')).toBeInTheDocument());
    expect(sessionStorage.getItem('monisplit:filters:g-u-chip3')).toBeNull();
  });

  it('two people with the same name get distinct labels in the payer and split controls (review 11-07 #3)', async () => {
    const labels = participantLabels([{ participantId: 'a', displayName: 'A' }, { participantId: 'b', displayName: 'A' }]);
    expect(labels.get('a')).not.toBe(labels.get('b'));
    mount(0, 'u-twins', 'owner', [person('a', 'u-twins'), { ...person('b'), displayName: 'A' }]);
    await screen.findByLabelText('Search by name or amount');
    fireEvent.keyDown(document.body, { key: 'n' });
    const dialog = await screen.findByRole('dialog');
    const payer = within(dialog).getByLabelText(/Paid by/) as HTMLSelectElement;
    expect([...payer.options].map((o) => o.textContent).slice(0, 3)).toEqual(['Choose…', labels.get('a'), labels.get('b')]);
    const split = within(dialog).queryByRole('combobox', { name: 'Split between' });
    if (split) fireEvent.change(split, { target: { value: 'SOME' } });
    else fireEvent.click(within(dialog).getByLabelText('Everyone sharing on this date'));
    expect(within(dialog).getByLabelText(labels.get('a')!)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(labels.get('b')!)).toBeInTheDocument();
  });

  it('a CSV export with two people of the same name keeps the raw name in Name and the label beside it', async () => {
    const labels = participantLabels([{ participantId: 'a', displayName: 'A' }, { participantId: 'b', displayName: 'A' }]);
    const blobs: Blob[] = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn((b: Blob) => { blobs.push(b); return 'blob:x'; }), revokeObjectURL: vi.fn() }));
    mount(1, 'u-twins-csv', 'owner', [person('a', 'u-twins-csv'), { ...person('b'), displayName: 'A' }]);
    fireEvent.click(await screen.findByText('Share and export'));
    const download = screen.getByRole('button', { name: 'Download CSV' });
    await waitFor(() => expect(download).toBeEnabled());
    fireEvent.click(download);
    const rows = (await blobs[0].text()).split('\r\n');
    expect(rows).toContainEqual(expect.stringMatching(new RegExp(`^"a","A","${labels.get('a')}"`)));
    expect(rows).toContainEqual(expect.stringMatching(new RegExp(`^"b","A","${labels.get('b')}"`)));
  });

  it('"Last 7 days" moves at midnight in the group\'s time zone while the page stays open (review 11-07 #113)', async () => {
    sessionStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date('2026-02-07T18:29:00Z')); // 23:59 in Kolkata; the expense (02-01) is 7 days back
      const items = [{ entityType: 'group', doc: { ...grp, accountingTimeZone: 'Asia/Kolkata' } }, { entityType: 'participant', doc: person('a', 'u-midnight') }, { entityType: 'participant', doc: person('b') }, { entityType: 'expense', doc: expense(1) }]
        .map((x, i) => ({ ...x, seq: i + 1 }));
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/v1/auth/session') return ok({ uid: 'u-midnight', email: 'a@b.co', csrfToken: 'tok' });
        const m = /changes\?since=(\d+)/.exec(url);
        if (m) { const rest = items.filter((x) => x.seq > Number(m[1])); return ok({ items: rest, nextSeq: rest.length ? rest[rest.length - 1].seq : Number(m[1]), hasMore: false }); }
        return json(404, {});
      }));
      window.location.hash = '#expenses';
      render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g-midnight')} /></SessionProvider>);
      fireEvent.click(await screen.findByRole('button', { name: 'Last 7 days' }));
      await waitFor(() => expect(screen.getByText('1 expense')).toBeInTheDocument());
      // Polls keep coming back empty, so the snapshot never changes; only the date does.
      await act(async () => { vi.advanceTimersByTime(61_000); });
      await waitFor(() => expect(screen.getByText('0 expenses')).toBeInTheDocument());
    } finally { vi.useRealTimers(); }
  });

  it('/ jumps to search and N opens the new-expense form, but not while typing', async () => {
    sessionStorage.clear();
    mount(2, 'u-keys', 'owner');
    const search = await screen.findByLabelText('Search by name or amount');
    fireEvent.keyDown(document.body, { key: '/' });
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.keyDown(search, { key: 'n' });
    expect(screen.queryByRole('dialog')).toBeNull();
    (search as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('an unlinked account sees no balance on the page', async () => {
    mount(2, 'u-other'); // feed links participant a to "u1", not this account
    expect(await screen.findByText(/not linked to a person/)).toBeInTheDocument();
    expect(screen.getByText('Your position')).toBeInTheDocument();
  });
});
