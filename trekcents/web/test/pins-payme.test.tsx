import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { pinnedFirst, readPayHandles, readPins, setPinned, writePayHandles } from '../src/groups/localPrefs';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'USD', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'USD', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 4, entityType: 'expense', doc: lunch }], nextSeq: 4, hasMore: false };
const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];

function mockApi(count: number) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok(names.slice(0, count).map((n, i) => ({ groupId: `g${i}`, role: 'owner', revoked: false, members: 2 })));
    const gid = /groups\/g(\d)\/changes/.exec(url);
    if (gid) return ok({ ...feed, items: [{ seq: 1, entityType: 'group', doc: { ...grp, name: names[Number(gid[1])] } }, ...feed.items.slice(1)] });
    if (url.includes('/changes')) return ok(feed);
    if (url.includes('/v1/call/')) return json(403, { error: { details: {} } });
    return json(404, {});
  }));
}
const renderAt = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);

beforeEach(() => { setLanguage('en'); clearStores(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('local preferences', () => {
  it('scopes pins to the account and sorts pinned first, stably', () => {
    setPinned('u1', 'g2', true);
    expect([...readPins('u1')]).toEqual(['g2']);
    expect(readPins('u2').size).toBe(0);
    expect(pinnedFirst([{ groupId: 'g1' }, { groupId: 'g2' }, { groupId: 'g3' }], readPins('u1')).map((g) => g.groupId)).toEqual(['g2', 'g1', 'g3']);
    expect(setPinned('u1', 'g2', false).size).toBe(0);
  });
  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readPins('u1').size).toBe(0);
    expect(setPinned('u1', 'g1', true).size).toBe(0);
    expect(readPayHandles()).toEqual({});
    expect(writePayHandles({ venmo: 'abcde' })).toBe(false);
  });
  it('drops invalid stored handles', () => {
    localStorage.setItem('monisplit.payHandles.v1', JSON.stringify({ venmo: 'ok_name', paypal: 'bad handle!', upi: 5 }));
    expect(readPayHandles()).toEqual({ venmo: 'ok_name' });
  });
});

describe('Home pins and search', () => {
  it('has no search box with 4 or fewer groups', async () => {
    mockApi(4);
    renderAt('/');
    await screen.findByText('Delta');
    expect(screen.queryByLabelText('Search groups')).toBeNull();
  });
  it('pins a group to the top, labels it, and filters by name', async () => {
    mockApi(5);
    renderAt('/');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Pin Echo' }));
    await waitFor(() => expect(document.querySelector('ul.group-list li')!.textContent).toContain('Echo'));
    expect(screen.getByText('Pinned')).toBeTruthy();
    expect(readPins('u1').has('g4')).toBe(true);
    await user.type(screen.getByLabelText('Search groups'), 'zzz');
    expect(await screen.findByText('No groups match “zzz”.')).toBeTruthy();
    await user.clear(screen.getByLabelText('Search groups'));
    await user.type(screen.getByLabelText('Search groups'), 'brav');
    expect(screen.getByText('Bravo')).toBeTruthy();
    expect(screen.queryByText('Alpha')).toBeNull();
  });
});

describe('Get paid back', () => {
  it('validates and saves handles locally', async () => {
    mockApi(1);
    renderAt('/account');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Venmo'), '@Some_User');
    await user.type(screen.getByPlaceholderText('name@bank'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("That doesn't look right.")).toBeTruthy();
    expect(readPayHandles()).toEqual({});
    await user.clear(screen.getByPlaceholderText('name@bank'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(readPayHandles()).toEqual({ venmo: 'Some_User' });
  });
  it('adds Venmo and PayPal links to the reminder when you are owed', async () => {
    writePayHandles({ venmo: 'Some_User', paypal: 'somebody' });
    mockApi(1);
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    window.location.hash = '#expenses';
    renderAt('/groups/g0');
    const user = userEvent.setup();
    await screen.findByText('Alpha');
    await user.click(await screen.findByRole('button', { name: 'Send a reminder to B', hidden: true }));
    const text = (share.mock.calls[0] as unknown as [{ text: string }])[0].text;
    expect(text).toContain('Pay via Venmo: https://venmo.com/Some_User?txn=pay&amount=5.00');
    expect(text).toContain('Pay via PayPal: https://www.paypal.me/somebody/5.00USD');
    delete (navigator as { share?: unknown }).share;
  });
});
