// Identity isolation 2.5: a Google web account adds email sign-in from the home page's account area.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = (methods?: { email: string | null; providers: string[] }, extra: object = {}) => json(200, { data: { uid: 'web-uid', email: 'gina@b.co', methods, csrfToken: 'tok', ...extra } });
function mockApi(handler: (url: string, init?: RequestInit) => Response | undefined) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init) ?? (url === '/api/v1/me/groups' ? json(200, { data: [] }) : json(404, {})));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const app = (path = '/account') => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
const google = { email: null, providers: ['google'] };
beforeEach(() => { setLanguage('en'); });

describe('also sign in with email (web)', () => {
  it('a Google-only account sees the reminder, adds an address with a code, and then shows it as a method', async () => {
    let enrolled = false;
    const fetchMock = mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(enrolled ? { email: 'gina@b.co', providers: ['email', 'google'] } : google);
      if (url === '/api/v1/call/v2StartEmailEnroll') return json(200, { data: { sent: true } });
      if (url === '/api/v1/call/v2VerifyEmailEnroll') { enrolled = true; return json(200, { data: { email: 'gina@b.co' } }); }
    });
    app();
    expect(await screen.findByText('Signs in with: Google')).toBeInTheDocument();
    expect(screen.getByText(/signs in only with Google/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Also sign in with email' }));
    await userEvent.type(screen.getByLabelText('Email address'), 'gina@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText(/6-digit code we sent to gina@b.co/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Add this email' }));
    expect(await screen.findByRole('status')).toHaveTextContent('gina@b.co now signs in to this account');
    expect(await screen.findByText('Signs in with: Email (gina@b.co), Google')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Also sign in with email' })).toBeNull();
    expect(screen.queryByText(/signs in only with Google/)).toBeNull();
    const verify = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/call/v2VerifyEmailEnroll')!;
    expect(JSON.parse(verify[1]!.body as string)).toEqual({ email: 'gina@b.co', code: '123456' });
    expect((verify[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
  });

  it('a Google account with a separate email-code account for its address says where the groups are, and offers sign out', async () => {
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(google, { emailAccountElsewhere: true });
    });
    app('/');
    expect(await screen.findByText(/also has a separate account that signs in with an email code/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out to use the email code' })).toBeInTheDocument();
  });

  it('an email-only account can add Google, and a refused add explains itself', async () => {
    window.history.pushState({}, '', '/?google=in-use');
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session({ email: 'gina@b.co', providers: ['email'] });
      if (url === '/api/v1/auth/methods') return json(200, { data: { email: true, google: true } });
    });
    app();
    const link = await screen.findByRole('link', { name: 'Also sign in with Google' });
    expect(link).toHaveAttribute('href', '/api/v1/auth/google/enroll?returnTo=%2Faccount');
    expect(screen.getByRole('alert')).toHaveTextContent(/already belongs to an account with groups/);
    window.history.pushState({}, '', '/');
  });

  it('an address that signs in to another account is refused and nothing changes', async () => {
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(google);
      if (url === '/api/v1/call/v2StartEmailEnroll') return json(200, { data: { sent: true } });
      if (url === '/api/v1/call/v2VerifyEmailEnroll') return json(409, { error: { details: { code: 'EMAIL_IN_USE' } } });
    });
    app();
    await userEvent.click(await screen.findByRole('button', { name: 'Also sign in with email' }));
    await userEvent.type(screen.getByLabelText('Email address'), 'other@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText(/6-digit code/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Add this email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already signs in to a different account');
    expect(screen.getByText('Signs in with: Google')).toBeInTheDocument();
  });

  it('an email account sees its address and no offer', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session({ email: 'a@b.co', providers: ['email'] }) : undefined));
    app();
    expect(await screen.findByText('Signs in with: Email (a@b.co)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Also sign in with email' })).toBeNull();
  });

  it('an account with no sign-in method is told to add email when creating a group is refused (2.6)', async () => {
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session({ email: null, providers: [] });
      if (url === '/api/v1/call/v2CreateGroup') return json(400, { error: { details: { code: 'SIGN_IN_REQUIRED' } } });
    });
    app('/');
    await userEvent.type(await screen.findByLabelText('Group name'), 'Trip');
    await userEvent.type(screen.getByLabelText('Your name in this group'), 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    expect(await screen.findByText(/needs email sign-in\. Use "Also sign in with email"/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open your account' })).toHaveAttribute('href', '/account');
  });

  it('a Worker without sign-in methods shows nothing new', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session() : undefined));
    app();
    expect(await screen.findByRole('heading', { name: 'Account' })).toBeInTheDocument();
    expect(screen.queryByText(/Signs in with/)).toBeNull();
  });
});
