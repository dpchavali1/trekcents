// Redesign batch A: Home (new-group disclosure, one list, navigate after create) and the /account page + header menu.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import webResources from '../src/i18n/webResources.json';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const gdoc = (name: string, cur: string) => ({ name, groupCurrencyCode: cur, currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' });
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);

function mock(opts: { groups?: unknown[]; methods?: object; calls?: { url: string; body?: any }[] } = {}) {
  const calls = opts.calls ?? [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok', methods: opts.methods ?? { email: 'a@b.co', providers: ['email'] } });
    if (url === '/api/v1/me/groups') return ok(opts.groups ?? []);
    if (url.includes('g1/changes')) return ok({ items: [{ entityType: 'group', doc: gdoc('Goa trip', 'INR') }] });
    if (url.includes('g2/changes')) return ok({ items: [{ entityType: 'group', doc: gdoc('Flat', 'EUR') }] });
    if (url.includes('v2SetProfile')) return ok({ displayName: 'Ashax' });
    if (url.includes('v2GetProfile')) return ok({ displayName: 'Asha' });
    if (url.includes('v2CreateGroup')) return ok({});
    if (url.includes('/auth/methods')) return ok({ email: true });
    return json(404, {});
  }));
  return calls;
}
const two = [{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }, { groupId: 'g2', role: 'viewer', revoked: false, members: 3 }];

beforeEach(() => { setLanguage('en'); localStorage.clear(); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Home', () => {
  it('lists groups in one list with the currency on each row (no per-currency sections)', async () => {
    mock({ groups: two }); app('/');
    const row = (await screen.findByText('Goa trip')).closest('a')!;
    expect(row).toHaveTextContent('INR');
    expect(screen.getByText('Flat').closest('a')).toHaveTextContent('EUR');
    expect(screen.queryByRole('region', { name: 'INR' })).toBeNull();
    expect(screen.getAllByRole('list').filter((l) => l.classList.contains('group-list'))).toHaveLength(1);
  });

  it('with groups the create form is behind a New group button that reports its state and focuses the form', async () => {
    mock({ groups: two }); app('/');
    await screen.findByText('Goa trip');
    const btn = screen.getByRole('button', { name: /New group/ });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('create-group')).toHaveClass('is-collapsed');
    await userEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('create-group')).not.toHaveClass('is-collapsed');
    expect(screen.getByLabelText('Group name')).toHaveFocus();
  });

  it('with no groups the form is open and the empty state stays', async () => {
    mock({ groups: [] }); app('/');
    expect(await screen.findByText('Your first group starts here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New group/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens the new group after creating it', async () => {
    const calls = mock({ groups: [] }); app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Trip');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    const created = await waitFor(() => { const c = calls.find((x) => x.url.endsWith('v2CreateGroup')); expect(c).toBeTruthy(); return c!; });
    await waitFor(() => expect(calls.some((c) => c.url.includes(`/groups/${created.body.groupId}/changes`))).toBe(true));
    expect(screen.queryByLabelText('Group name')).toBeNull();
  });

  it('no longer carries the account controls; it links to Account instead', async () => {
    mock({ groups: two }); app('/');
    await screen.findByText('Goa trip');
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
    expect(screen.queryByLabelText('Your name')).toBeNull();
    expect(screen.getByRole('link', { name: 'Account settings' })).toHaveAttribute('href', '/account');
  });
});

describe('header account menu', () => {
  it('shows who you are, links to Account and signs out', async () => {
    mock({ groups: two }); app('/');
    const summary = await screen.findByLabelText('Account menu');
    const menu = summary.closest('details')!;
    expect(within(menu).getByText('Signed in with an email code as a@b.co')).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account');
    expect(within(menu).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
  it('is absent when signed out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } })));
    app('/');
    await screen.findByRole('heading', { name: 'Stop entering expenses. Just share them.' });
    expect(screen.queryByLabelText('Account menu')).toBeNull();
  });
});

describe('signed-out Home', () => {
  it('leads with the app tour video in the hero, right after the headline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } })));
    app('/');
    const h1 = await screen.findByRole('heading', { level: 1, name: 'Stop entering expenses. Just share them.' });
    const video = h1.closest('section')!.querySelector('video')!;
    expect(video.querySelector('source')).toHaveAttribute('src', '/promo/monisplit-v1-en.mp4');
    const follows = (a: Node, b: Node) => a.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING;
    expect(follows(h1, video)).toBe(true);
    expect(follows(video, screen.getByRole('link', { name: /Sign in to get started/ }))).toBe(true);
    expect(follows(video, screen.getByRole('heading', { name: 'Spend together. Settle clearly.' }))).toBe(true);
  });
});

describe('/account', () => {
  it('holds name, sign-in methods and a danger zone with a danger delete button', async () => {
    mock({ methods: { email: 'a@b.co', providers: ['email'] } }); app('/account');
    expect(await screen.findByRole('heading', { name: 'Account', level: 1 })).toBeInTheDocument();
    expect(await screen.findByLabelText('Your name')).toHaveValue('Asha');
    expect(await screen.findByText('Signs in with: Email (a@b.co)')).toBeInTheDocument();
    const zone = screen.getByRole('heading', { name: 'Danger zone' }).closest('section')!;
    expect(within(zone).getByRole('button', { name: 'Delete my account' })).toHaveClass('btn', 'danger');
  });
  it('offers phone link and recovery only without email sign-in', async () => {
    mock({ methods: { email: 'a@b.co', providers: ['email'] } }); app('/account');
    await screen.findByRole('heading', { name: 'Account', level: 1 });
    expect(screen.queryByRole('link', { name: 'Link my phone' })).toBeNull();
    cleanup();
    mock({ methods: { email: null, providers: [] } }); app('/account');
    expect(await screen.findByRole('link', { name: 'Link my phone' })).toHaveAttribute('href', '/link');
    expect(screen.getByRole('link', { name: 'Recover on a new phone' })).toHaveAttribute('href', '/recover');
  });
  it('sends a signed-out visitor home', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } })));
    app('/account');
    expect(await screen.findByRole('heading', { name: 'Stop entering expenses. Just share them.' })).toBeInTheDocument();
  });
  it('saving the name confirms with a visible status', async () => {
    mock({}); app('/account');
    const input = await screen.findByLabelText('Your name');
    await waitFor(() => expect(input).toHaveValue('Asha'));
    await userEvent.type(input, 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
  });
});

describe('strings', () => {
  it('every new batch-A key has hi and te', () => {
    for (const k of ['Account', 'Account menu', 'Account settings', 'New group', 'Signed in', 'Profile', 'Sign-in methods', 'Phone', 'Danger zone', 'Open your account', 'This is how other people see you in this group.', 'Could not load your groups. Check your connection and try again.', 'Loading your groups…']) {
      const v = (webResources as Record<string, { hi?: string; te?: string }>)[k];
      expect(v?.hi, k).toBeTruthy(); expect(v?.te, k).toBeTruthy();
    }
  });
});
