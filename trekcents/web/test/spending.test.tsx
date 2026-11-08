// Review 11-07 #5: My spending names groups whose numbers are cached (with when they were last updated), and its
// error has a working Try again.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { getStore } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingStartDate: '2026-01-01', accountingTimeZone: 'Asia/Kolkata' };
const items = (uid: string) => [
  { entityType: 'group', doc: grp },
  { entityType: 'participant', doc: { participantId: 'a', displayName: 'A', effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid: uid, revision: 1 } },
  { entityType: 'expense', doc: { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1234, originalAmountMinor: 1234, originalCurrencyCode: 'INR', categoryId: 'food', revision: 1 } },
].map((x, i) => ({ ...x, seq: i + 1 }));

/** `fail.groups` breaks the group list; `fail.feed` breaks full feed reads (the one-row group summary still works). */
function stub(uid: string, fail: { groups: boolean; feed: boolean }) {
  const fetch = vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid, email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return fail.groups ? json(500, {}) : ok([{ groupId: 'g-' + uid, role: 'owner', revoked: false, members: 1 }]);
    const m = /changes\?since=(\d+)&limit=(\d+)/.exec(url);
    if (m) {
      if (fail.feed && Number(m[2]) > 1) return json(503, {});
      const all = items(uid).filter((x) => x.seq > Number(m[1])).slice(0, Number(m[2]));
      const nextSeq = all.length ? all[all.length - 1].seq : Number(m[1]);
      return ok({ items: all, nextSeq, hasMore: nextSeq < 3 });
    }
    return json(404, {});
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const mount = () => render(<SessionProvider><RouterProvider router={createTestRouter('/spending')} /></SessionProvider>);

beforeEach(() => setLanguage('en'));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('an OFFLINE_STALE group is labelled as saved numbers with its last update time', async () => {
  const fail = { groups: false, feed: false };
  stub('u-stale', fail);
  const store = getStore('u-stale', 'g-u-stale');
  await store.sync();
  expect(store.getSnapshot().status).toBe('COMPLETE');
  fail.feed = true;
  mount();
  expect(await screen.findByText(/couldn't refresh/i)).toBeInTheDocument();
  expect(store.getSnapshot().status).toBe('OFFLINE_STALE');
  expect(screen.getAllByText(/Goa/).some((el) => /Updated/.test(el.textContent ?? ''))).toBe(true);
  expect(screen.getAllByText('₹12.34').length).toBeGreaterThan(0); // still shown, but marked
  expect(screen.getByText(/may be out of date/i)).toBeInTheDocument();
  // Back online: Try again refreshes and the stale label goes away.
  fail.feed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.queryByText(/couldn't refresh/i)).toBeNull());
  expect(store.getSnapshot().status).toBe('COMPLETE');
});

it('Try again reloads after the first load failed', async () => {
  const fail = { groups: true, feed: false };
  stub('u-retry', fail);
  mount();
  expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your groups.");
  fail.groups = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect((await screen.findAllByText('₹12.34')).length).toBeGreaterThan(0);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('coming back online reloads', async () => {
  const fail = { groups: true, feed: false };
  const fetch = stub('u-online', fail);
  mount();
  await screen.findByRole('alert');
  fail.groups = false;
  const before = fetch.mock.calls.length;
  window.dispatchEvent(new Event('online'));
  expect((await screen.findAllByText('₹12.34')).length).toBeGreaterThan(0);
  expect(fetch.mock.calls.length).toBeGreaterThan(before);
});
