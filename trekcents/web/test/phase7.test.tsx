// Redesign batch D: Help deep links, document.title, focus, icons, offline reasons.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', revision: 1 };
const feedOf = (parts: unknown[], ...items: unknown[]) => ({ items: [{ seq: 1, entityType: 'group', doc: grp }, ...parts.map((doc, i) => ({ seq: 2 + i, entityType: 'participant', doc })), ...items.map((doc, i) => ({ seq: 10 + i, entityType: 'expense', doc }))], nextSeq: 20, hasMore: false });
let feed = feedOf([person('a', 'u1'), person('b')], lunch);

function mockApi(role = 'owner') {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    if (/\/v1\/call\/v2ListInvites/.test(url)) return ok([]);
    if (/\/v1\/call\/v2(ListMembers|ListRequests)/.test(url)) return json(403, { error: { details: {} } });
    return ok({ revision: 1 });
  }));
}

const mount = (path: string) => {
  const router = createTestRouter(path);
  render(<SessionProvider><RouterProvider router={router} /></SessionProvider>);
  return router;
};
const setOnline = (on: boolean) => {
  Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });
  window.dispatchEvent(new Event(on ? 'online' : 'offline'));
};
beforeEach(() => { setLanguage('en'); clearStores(); window.location.hash = ''; feed = feedOf([person('a', 'u1'), person('b')], lunch); document.title = ''; });
afterEach(() => { cleanup(); setOnline(true); vi.unstubAllGlobals(); });

describe('Help deep links', () => {
  it('opens the topic and answer named by #help-<id> and focuses its question', async () => {
    mount('/help#help-add-expense');
    const item = await waitFor(() => { const el = document.getElementById('help-add-expense'); expect(el).not.toBeNull(); return el as HTMLDetailsElement; });
    await waitFor(() => expect(item.open).toBe(true));
    await waitFor(() => expect(item.querySelector('summary')).toHaveFocus());
  });
  it('opens a whole topic with #topic-<id> and focuses its heading', async () => {
    mount('/help#topic-people');
    const h = await screen.findByRole('heading', { name: 'People and invites' });
    await waitFor(() => expect(h).toHaveFocus());
  });
  it('ignores an unknown hash and shows the topic list', async () => {
    mount('/help#nope');
    expect(await screen.findByRole('heading', { name: 'Browse by topic' })).toBeInTheDocument();
  });
  it('a video offers a link to the written steps', async () => {
    mockApi();
    mount('/help');
    await userEvent.click(await screen.findByRole('button', { name: /Add an expense/ }));
    expect(screen.getByRole('link', { name: 'Read the written steps for this video' })).toHaveAttribute('href', '/help#help-add-expense');
  });
});

describe('contextual ? links', () => {
  it('the Group tabs link to the answer for the current tab', async () => {
    mockApi();
    mount('/groups/g1');
    await screen.findByRole('heading', { name: 'Goa', level: 1 });
    expect(screen.getByRole('link', { name: 'Help with Overview' })).toHaveAttribute('href', '/help#help-balances');
    await userEvent.click(screen.getByRole('tab', { name: 'Expenses' }));
    expect(screen.getByRole('link', { name: 'Help with Expenses' })).toHaveAttribute('href', '/help#help-add-expense');
  });
  it('the expense sheet link opens in a new tab so the form is kept', async () => {
    mockApi();
    window.location.hash = '#expenses';
    mount('/groups/g1');
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    const link = await screen.findByRole('link', { name: 'Help with Add expense (opens in a new tab)' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('href', '/help#help-add-expense');
  });
  it('the Account page links to sign-in help', async () => {
    mockApi();
    mount('/account');
    expect(await screen.findByRole('link', { name: 'Help with Account' })).toHaveAttribute('href', '/help#help-signin');
  });
});

describe('document title, language and focus', () => {
  it('names the page for each route', async () => {
    mockApi();
    const router = mount('/help');
    await screen.findByRole('heading', { name: 'Help', level: 1 });
    expect(document.title).toBe('Help · MoniSplit');
    await act(async () => { await router.navigate('/account'); });
    await screen.findByRole('heading', { name: 'Account', level: 1 });
    expect(document.title).toBe('Account · MoniSplit');
    await act(async () => { await router.navigate('/nowhere'); });
    expect(document.title).toBe('Page not found · MoniSplit');
  });
  it('uses the group name as the title', async () => {
    mockApi();
    mount('/groups/g1');
    await screen.findByRole('heading', { name: 'Goa', level: 1 });
    await waitFor(() => expect(document.title).toBe('Goa · MoniSplit'));
  });
  it('keeps <html lang> in step with the language setting', () => {
    setLanguage('hi'); expect(document.documentElement.lang).toBe('hi');
    setLanguage('te'); expect(document.documentElement.lang).toBe('te');
    setLanguage('en'); expect(document.documentElement.lang).toBe('en');
  });
  it('moves focus to the page heading when the route changes', async () => {
    mockApi();
    const router = mount('/help');
    await screen.findByRole('heading', { name: 'Help', level: 1 });
    await act(async () => { await router.navigate('/account'); });
    const h1 = await screen.findByRole('heading', { name: 'Account', level: 1 });
    await waitFor(() => expect(h1).toHaveFocus());
    expect(h1).toHaveAttribute('tabindex', '-1');
  });
  it('shows a Group created notice after creating a group', async () => {
    mockApi();
    const router = mount('/');
    await act(async () => { await router.navigate('/groups/g1', { state: { created: true } }); });
    expect(await screen.findByText('Group created.')).toBeInTheDocument();
  });
});

describe('icons', () => {
  it('every inline icon is hidden from assistive technology and keeps the button names', async () => {
    mockApi();
    window.location.hash = '#expenses';
    mount('/groups/g1');
    await screen.findByRole('button', { name: 'Edit Lunch' });
    const icons = document.querySelectorAll('svg.icon');
    expect(icons.length).toBeGreaterThan(0);
    icons.forEach((svg) => { expect(svg).toHaveAttribute('aria-hidden', 'true'); expect(svg).toHaveAttribute('focusable', 'false'); });
    expect(screen.getByRole('button', { name: 'Add expense' })).toBeInTheDocument();
  });
});

describe('offline', () => {
  it('Mark as paid is aria-disabled with a visible reason, and does nothing', async () => {
    mockApi();
    mount('/groups/g1');
    const btn = await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' });
    expect(btn).not.toHaveAttribute('aria-disabled');
    act(() => setOnline(false));
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).not.toBeDisabled();
    const reason = document.getElementById(btn.getAttribute('aria-describedby')!)!;
    expect(reason).toHaveTextContent('You are offline. Reconnect to do this.');
    await userEvent.click(btn);
    expect(screen.queryByRole('button', { name: /^Record payment/ })).toBeNull();
  });
  it('Save in the expense sheet is aria-disabled with a reason while offline', async () => {
    mockApi();
    window.location.hash = '#expenses';
    mount('/groups/g1');
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    const save = await screen.findByRole('button', { name: 'Save' });
    act(() => setOnline(false));
    expect(save).toHaveAttribute('aria-disabled', 'true');
    expect(document.getElementById(save.getAttribute('aria-describedby')!)).toHaveTextContent('You are offline');
    const fetches = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    await userEvent.click(save);
    expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(fetches);
  });
  it('Create invite link is aria-disabled with a reason while offline', async () => {
    mockApi();
    window.location.hash = '#people';
    mount('/groups/g1');
    const btn = await screen.findByRole('button', { name: 'Create invite link' });
    act(() => setOnline(false));
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(document.getElementById(btn.getAttribute('aria-describedby')!)).toHaveTextContent('Reconnect');
  });
});
