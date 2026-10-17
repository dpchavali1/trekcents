// Redesign phase 1: sign-in explainer and last-used tag, recovery notices, role display, danger buttons, control borders.
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';
import { LINE_STRONG, tokensCss } from '../src/theme/cssVars';
import { dark, light } from '@shared/theme/tokens';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const out = () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } });
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);

const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }], cursor: '3', hasMore: false, snapshotAt: 1 };

function home(opts: { session?: object; groups?: unknown[]; role?: string; hold?: Promise<void> } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok', ...opts.session });
    if (url === '/api/v1/me/groups') { await opts.hold; return ok(opts.groups ?? [{ groupId: 'g1', role: opts.role ?? 'owner', revoked: false, members: 2 }]); }
    if (url.includes('/changes')) return ok(feed);
    if (url.includes('/auth/methods')) return ok({ email: true, google: true });
    if (url.includes('v2GetProfile')) return ok({ displayName: null });
    return json(404, {});
  }));
}

beforeEach(() => { setLanguage('en'); localStorage.clear(); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('sign-in page', () => {
  const signedOut = () => vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('/auth/methods') ? ok({ email: true, google: true }) : out())));
  it('explains that Google and an emailed code are separate accounts, with two equally labelled options and no tag by default', async () => {
    signedOut(); app('/sign-in');
    expect(await screen.findByText(/separate sign-ins\. Each opens its own account\. Use the same method you used before/)).toBeInTheDocument();
    const google = screen.getByRole('region', { name: 'Sign in with Google' });
    const email = screen.getByRole('region', { name: 'Sign in with an emailed code' });
    expect(within(google).getByRole('link', { name: /Continue with Google/ })).toHaveClass('secondary');
    expect(within(email).getByRole('button', { name: 'Email me a code' })).toHaveClass('secondary');
    expect(screen.queryByText('Last used')).toBeNull();
  });
  it('tags the method this browser last used, and remembers Google when its flow starts', async () => {
    signedOut(); localStorage.setItem('trekcents.lastSignIn', 'email'); app('/sign-in');
    const email = await screen.findByRole('region', { name: /Sign in with an emailed code/ });
    expect(within(email).getByText('Last used')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: /Sign in with Google/ })).queryByText('Last used')).toBeNull();
    const link = screen.getByRole('link', { name: /Continue with Google/ });
    link.addEventListener('click', (e) => e.preventDefault());
    await userEvent.click(link);
    expect(localStorage.getItem('trekcents.lastSignIn')).toBe('google');
  });
  it('remembers email once a code is verified', async () => {
    let signedIn = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return signedIn ? ok({ uid: 'u1', email: 'a@b.co', csrfToken: 't' }) : out();
      if (url.includes('/auth/methods')) return ok({ email: true, google: true });
      if (url === '/api/v1/auth/email/start') return ok({ sent: true });
      if (url === '/api/v1/auth/email/verify') { signedIn = true; return ok({ uid: 'u1', csrfToken: 't' }); }
      return json(404, {});
    }));
    app('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await userEvent.type(await screen.findByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByText(/Signed in as a@b.co/);
    expect(localStorage.getItem('trekcents.lastSignIn')).toBe('email');
  });
  it('works when storage throws', async () => {
    signedOut();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    app('/sign-in');
    const link = await screen.findByRole('link', { name: /Continue with Google/ });
    link.addEventListener('click', (e) => e.preventDefault());
    await userEvent.click(link);
    expect(screen.queryByText('Last used')).toBeNull();
  });
});

describe('home recovery cues and account line', () => {
  it('hides the retired link and recovery routes for an account with email sign-in, keeps them for Google-only', async () => {
    home({ session: { methods: { email: 'a@b.co', providers: ['email'] } } });
    app('/account');
    await screen.findByRole('heading', { name: 'Account' });
    expect(screen.queryByRole('link', { name: 'Link my phone' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Recover on a new phone' })).toBeNull();
  });
  it('still offers them to a Google-only account', async () => {
    home({ session: { methods: { email: null, providers: ['google'] } } });
    app('/account');
    expect(await screen.findByRole('link', { name: 'Link my phone' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recover on a new phone' })).toBeInTheDocument();
  });
  it('shows the other-account notice as a note at the top of Home, with the sign-out action', async () => {
    home({ session: { emailAccountElsewhere: true, methods: { email: null, providers: ['google'] } } });
    app('/');
    const note = await screen.findByRole('note');
    expect(note).toHaveClass('notice');
    expect(note).toHaveTextContent('This address also has a separate account that signs in with an email code.');
    expect(within(note).getByRole('button', { name: 'Sign out to use the email code' })).toBeInTheDocument();
    expect(screen.getAllByRole('note')).toHaveLength(1);
  });
  it('shows the empty-Home hint as a normal-size note, not small text', async () => {
    home({ groups: [] });
    app('/');
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Expecting groups you already have?');
    expect(note.querySelector('small')).toBeNull();
    expect(screen.queryByText('Your first group starts here')).toBeInTheDocument();
  });
  it('shows no hint when groups exist', async () => {
    home(); app('/');
    await screen.findByText('Goa').catch(() => undefined);
    await screen.findByText(/2 people/);
    expect(screen.queryByRole('note')).toBeNull();
  });
  it.each([
    [{ email: null, providers: ['google'] }, 'Signed in with Google as a@b.co'],
    [{ email: 'a@b.co', providers: ['email'] }, 'Signed in with an email code as a@b.co'],
    [{ email: 'a@b.co', providers: ['email', 'google'] }, 'Signed in as a@b.co'],
  ])('names the sign-in method from the session (%j)', async (methods, text) => {
    home({ session: { methods } }); app('/');
    expect(await screen.findByText(text)).toBeInTheDocument();
  });
});

describe('roles', () => {
  it('translates the role on the Home row', async () => {
    setLanguage('hi'); home({ role: 'viewer' }); app('/');
    expect(await screen.findByText(/दर्शक/)).toBeInTheDocument();
    expect(screen.queryByText(/viewer/)).toBeNull();
  });
  it('shows a role chip and write controls for an editor', async () => {
    home({ role: 'editor' }); app('/groups/g1');
    expect(await screen.findByText('Your role: editor')).toHaveClass('chip');
    expect(await screen.findByRole('button', { name: /Add expense/ })).toBeInTheDocument();
    expect(screen.queryByText(/View only/)).toBeNull();
  });
  it('tells a viewer the group is view only and offers no write controls', async () => {
    home({ role: 'viewer' }); app('/groups/g1');
    expect(await screen.findByText('Your role: viewer')).toBeInTheDocument();
    expect(screen.getByText('View only: you can see this group but not change it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add expense/ })).toBeNull();
    expect(screen.queryByRole('status', { name: 'Checking your access…' })).toBeNull();
  });
  it('shows a placeholder, not nothing, until the role is known', async () => {
    let release!: () => void;
    home({ role: 'owner', hold: new Promise<void>((r) => { release = r; }) }); app('/groups/g1');
    const sk = await screen.findByRole('status', { name: 'Checking your access…' });
    expect(sk).toHaveClass('skeleton');
    expect(screen.queryByText(/View only/)).toBeNull();
    release();
    expect(await screen.findByRole('button', { name: /Add expense/ })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Checking your access…' })).toBeNull();
  });
});

describe('danger buttons', () => {
  it('Delete account permanently uses the danger style', async () => {
    home({ groups: [] }); app('/account');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }));
    expect(screen.getByRole('button', { name: 'Delete account permanently' })).toHaveClass('btn', 'danger');
  });
});

describe('control borders', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  it('--line-strong is defined for light and dark and reaches 3:1 on bg, surface and surface2', () => {
    const css = tokensCss();
    expect(css.match(/--line-strong:/g)).toHaveLength(3);
    for (const [name, p] of [['light', light], ['dark', dark]] as const) {
      for (const bg of [p.bg, p.surface, p.surface2]) expect(ratio(LINE_STRONG[name], bg), `${name} ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });
});
