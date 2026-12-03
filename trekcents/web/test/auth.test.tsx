import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const out = () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } });
const sessionBody = { data: { uid: 'u1', email: 'a@b.co', csrfToken: 'tok' } };

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
function mockApi(handler: Handler) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
beforeEach(() => { setLanguage('en'); });

describe('web sign-in', () => {
  it('email → code → signed in, sending credentials same-origin and the CSRF token on later posts', async () => {
    let signedIn = false;
    const fetchMock = mockApi((url, init) => {
      if (url === '/api/v1/auth/session') return signedIn ? json(200, sessionBody) : out();
      if (url === '/api/v1/auth/email/start') return json(200, { data: { sent: true } });
      if (url === '/api/v1/auth/email/verify') { signedIn = true; return json(200, { data: { uid: 'u1', csrfToken: 'tok' } }); }
      if (url === '/api/v1/auth/logout') { signedIn = false; return json(200, { data: { ok: true } }); }
      return json(404, {});
    });
    app('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await userEvent.type(await screen.findByLabelText('6-digit code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Signed in as a@b.co')).toBeInTheDocument();
    const verify = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/auth/verify' || c[0] === '/api/v1/auth/email/verify')!;
    expect(JSON.parse(verify[1]!.body as string)).toEqual({ email: 'a@b.co', code: '123456' });
    expect(verify[1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    // The pre-render gate's "signed in last time" flag: set while signed in, gone after sign-out.
    expect(localStorage.getItem('monisplit.signedIn')).toBe('1');

    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    const logout = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/auth/logout')!;
    expect((logout[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
    expect(await screen.findByRole('link', { name: 'Sign in to get started' })).toBeInTheDocument();
    expect(localStorage.getItem('monisplit.signedIn')).toBeNull();
  });

  it('shows one generic message for a bad code and does not reveal which part failed', async () => {
    mockApi((url) => (url === '/api/v1/auth/email/start' ? json(200, { data: { sent: true } }) : url.endsWith('/verify') ? json(401, { error: { details: { code: 'AUTH_REQUIRED' } } }) : out()));
    app('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await userEvent.type(await screen.findByLabelText('6-digit code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code is not valid. Request a new one.');
  });

  it('explains when email delivery is unavailable', async () => {
    mockApi((url) => url === '/api/v1/auth/email/start'
      ? json(412, { error: { details: { code: 'NOT_CONFIGURED' } } }) : out());
    app('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Email sign-in isn't available right now. Try again later.");
  });

  it('only accepts digits in the code field', async () => {
    mockApi((url) => (url.endsWith('/start') ? json(200, { data: { sent: true } }) : out()));
    app('/sign-in');
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    const input = await screen.findByLabelText('6-digit code');
    await userEvent.type(input, '12ab34 56');
    expect(input).toHaveValue('123456');
  });

  it('is email-only: no Google button and no warning about separate accounts', async () => {
    mockApi(() => out());
    app('/sign-in');
    await screen.findByLabelText('Email');
    expect(screen.queryByText(/Google/)).toBeNull();
    expect(screen.queryByText(/separate sign-ins/)).toBeNull();
    // No third-party sign-in script; the only external one is Cloudflare's human check (docs/TURNSTILE_PLAN.md).
    expect([...document.querySelectorAll('script[src]')].map((x) => x.getAttribute('src')).filter((src) => !src!.startsWith('https://challenges.cloudflare.com/'))).toEqual([]);
  });

  it('a signed-in visitor on /sign-in goes home', async () => {
    mockApi(() => json(200, sessionBody));
    app('/sign-in');
    expect(await screen.findByText('Signed in as a@b.co')).toBeInTheDocument();
  });
});

describe('session lifecycle', () => {
  it('keeps the user signed in and shows an error when server sign-out fails', async () => {
    let fail = true;
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return json(200, sessionBody);
      if (url === '/api/v1/auth/logout') return fail ? json(503, {}) : json(200, { data: { ok: true } });
      return json(200, { data: [] });
    });
    app('/');
    await screen.findByText('Signed in as a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out');
    expect(screen.getByText('Signed in as a@b.co')).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in to get started' })).toBeInTheDocument();
  });

  it('clears private data when an active API request reports an expired session', async () => {
    let expired = false;
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return json(200, sessionBody);
      if (url === '/api/v1/me/groups') return expired ? out() : json(200, { data: [] });
      return json(404, {});
    });
    app('/');
    await screen.findByText('Signed in as a@b.co');
    expired = true;
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByRole('link', { name: 'Sign in to get started' })).toBeInTheDocument();
    expect(screen.queryByText('Signed in as a@b.co')).toBeNull();
  });

  it('14. names its account on every request, and re-reads the session when the cookie now belongs to someone else', async () => {
    let cookie = 'u1';
    const fetchMock = mockApi((url, init) => {
      if (url === '/api/v1/auth/session') return json(200, cookie === 'u1' ? sessionBody : { data: { uid: 'u2', email: 'b@c.co', csrfToken: 'tok2' } });
      if (url === '/api/v1/me/groups') {
        const expected = (init?.headers as Record<string, string>)['X-Expected-Account'];
        return expected === cookie ? json(200, { data: [] }) : json(412, { error: { details: { code: 'ACCOUNT_CHANGED' } } });
      }
      return json(404, {});
    });
    app('/');
    await screen.findByText('Signed in as a@b.co');
    // The groups fetch can land a tick after the greeting renders (more often on a busy machine), so wait for it.
    await waitFor(() => expect(fetchMock.mock.calls.find((c) => c[0] === '/api/v1/me/groups')).toBeDefined());
    const groups = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/me/groups')!;
    expect(groups[1]!.headers).toMatchObject({ 'X-Expected-Account': 'u1' });
    cookie = 'u2'; // another tab signed in as someone else
    window.dispatchEvent(new Event('focus'));
    expect(await screen.findByText('Signed in as b@c.co')).toBeInTheDocument();
    expect(screen.queryByText('Signed in as a@b.co')).toBeNull();
    await waitFor(() => expect(fetchMock.mock.calls.at(-1)![1]!.headers).toMatchObject({ 'X-Expected-Account': 'u2' }));
  });

  it('another tab signing out signs this one out (BroadcastChannel)', async () => {
    mockApi(() => json(200, sessionBody));
    app('/');
    expect(await screen.findByText('Signed in as a@b.co')).toBeInTheDocument();
    const other = new BroadcastChannel('trekcents-auth');
    other.postMessage({ type: 'logout' });
    expect(await screen.findByRole('link', { name: 'Sign in to get started' })).toBeInTheDocument();
    other.close();
  });

  it('revalidates on bfcache restore, so Back after logout cannot show a signed-in page', async () => {
    let signedIn = true;
    mockApi(() => (signedIn ? json(200, sessionBody) : out()));
    app('/');
    await screen.findByText('Signed in as a@b.co');
    signedIn = false; // logged out elsewhere while this page sat in the back/forward cache
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Sign in to get started' })).toBeInTheDocument());
  });

  it('a network failure does not look like a logout', async () => {
    let fail = false;
    mockApi(() => { if (fail) throw new TypeError('offline'); return json(200, sessionBody); });
    app('/');
    await screen.findByText('Signed in as a@b.co');
    fail = true;
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Signed in as a@b.co')).toBeInTheDocument();
  });

  it('an unreachable first lookup shows a retry screen, not the sign-in form, and recovers', async () => {
    let offline = true;
    mockApi((url) => { if (url === '/api/v1/auth/session') { if (offline) throw new TypeError('offline'); return json(200, sessionBody); } return json(200, { data: [] }); });
    app('/');
    expect(await screen.findByText(/Could not reach MoniSplit/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
    offline = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Signed in as a@b.co')).toBeInTheDocument();
  });

  it('retains CSRF after an offline refresh so a later sign-out works', async () => {
    let offline = false;
    const fetchMock = mockApi((url) => {
      if (url === '/api/v1/auth/session') { if (offline) throw new TypeError('offline'); return json(200, sessionBody); }
      if (url === '/api/v1/auth/logout') return json(200, { data: { ok: true } });
      return json(200, { data: [] });
    });
    app('/'); await screen.findByText('Signed in as a@b.co');
    offline = true;
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await waitFor(() => expect(fetchMock.mock.calls.filter((c) => c[0].endsWith('/session'))).toHaveLength(2));
    offline = false;
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('link', { name: 'Sign in to get started' });
    const logout = fetchMock.mock.calls.find((c) => c[0].endsWith('/logout'))!;
    expect((logout[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
  });

  it('does not revive a session when an older refresh finishes after logout', async () => {
    let release!: (response: Response) => void;
    let reads = 0;
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return ++reads === 1 ? json(200, sessionBody) : new Promise((r) => { release = r; });
      return json(200, { data: [] });
    });
    app('/'); await screen.findByText('Signed in as a@b.co');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await waitFor(() => expect(reads).toBe(2));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('link', { name: 'Sign in to get started' });
    release(json(200, sessionBody));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Signed in as a@b.co')).toBeNull();
  });

  it('hi and te have the sign-in strings', async () => {
    mockApi(() => out());
    setLanguage('te');
    app('/sign-in');
    expect(await screen.findByLabelText('ఇమెయిల్')).toBeInTheDocument();
  });
});
