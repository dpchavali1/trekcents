import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const on = vi.hoisted(() => ({ set: new Set<string>() }));
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => on.set.has(f) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
let listResponse: unknown = [];
let requestsResponse: unknown = null;
let membersResponse: unknown = null;
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const exp1 = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 4, entityType: 'expense', doc: exp1 }, { seq: 5, entityType: 'expense', doc: { ...exp1, expenseId: 'e2', description: 'Taxi', revision: 5, deletedAt: 9 } }], nextSeq: 5, hasMore: false };

type Call = { name: string; body: any };
function mockApi(role: string, onCall: (c: Call, n: number) => Response | Promise<Response>, theFeed: unknown = feed) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(theFeed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && m[1] === 'v2ListInvites') return ok([]);
    if (m && m[1] === 'v2ListGuestLinks') return ok(listResponse);
    if (m && m[1] === 'v2ListRequests') return requestsResponse ? ok(requestsResponse) : json(403, { error: { details: {} } });
    if (m && m[1] === 'v2ListMembers') return membersResponse ? ok(membersResponse) : json(403, { error: { details: {} } });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c, calls.length); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '#people';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { on.set = new Set(['guestLinks']); listResponse = []; requestsResponse = null; membersResponse = null; setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });



const future = Date.now() + 20 * 86400000;
describe('view-only link panel', () => {
  it('creates a 30-day link, shows the URL once with the warning, and lists links without a token', async () => {
    listResponse = [{ linkId: 'l1', mine: true, createdAt: 1_700_000_000_000, expiresAt: future, revokedAt: null }];
    const calls = mockApi('owner', (c) => (c.name === 'v2CreateGuestLink' ? ok({ linkId: 'l2', token: 'tok123', expiresAt: future }) : ok({})));
    await open();
    expect(await screen.findByText(/Anyone with this link can see/)).toBeTruthy();
    expect(await screen.findByText(/^created .* · expires /)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Create view-only link (30 days)' }));
    const input = await screen.findByDisplayValue(`${location.origin}/g/tok123`);
    expect(input).toBeTruthy();
    expect(screen.getByText(/cannot be shown again/)).toBeTruthy();
    expect(calls.find((c) => c.name === 'v2CreateGuestLink')!.body).toEqual({ groupId: 'g1', ttlDays: 30 });
  });

  it('revokes a link', async () => {
    listResponse = [{ linkId: 'l1', mine: true, createdAt: 1_700_000_000_000, expiresAt: future, revokedAt: null }];
    const calls = mockApi('editor', () => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: /Turn off link created 2023-11-14/ }));
    await waitFor(() => expect(calls.find((c) => c.name === 'v2RevokeGuestLink')?.body).toEqual({ groupId: 'g1', linkId: 'l1' }));
  });

  it('lets only the owner make a link (owner decision 11-12): an editor sees why, and no copy-with-link', async () => {
    mockApi('editor', () => ok({}));
    await open();
    expect(await screen.findByText('Only the group owner can make view-only links.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create view-only link (30 days)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy with view-only link', hidden: true })).toBeNull();
  });

  it('is hidden from viewers and when the flag is off', async () => {
    mockApi('viewer', () => ok({}));
    await open();
    expect(screen.queryByText('View-only link')).toBeNull();
    cleanup(); on.set = new Set();
    mockApi('owner', () => ok({}));
    await open();
    expect(screen.queryByText('View-only link')).toBeNull();
  });
});
