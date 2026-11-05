// Identity isolation 2.5: an account without email sign-in adds it from the home page's account area.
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
const none = { email: null, providers: [] as string[] };
beforeEach(() => { setLanguage('en'); });

describe('also sign in with email (web)', () => {
  it('an account with no sign-in method adds an address with a code, and then shows it as a method', async () => {
    let enrolled = false;
    const fetchMock = mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(enrolled ? { email: 'gina@b.co', providers: ['email'] } : none);
      if (url === '/api/v1/call/v2StartEmailEnroll') return json(200, { data: { sent: true } });
      if (url === '/api/v1/call/v2VerifyEmailEnroll') { enrolled = true; return json(200, { data: { email: 'gina@b.co' } }); }
    });
    app();
    await screen.findByRole('button', { name: 'Also sign in with email' });
    expect(screen.queryByText(/Signs in with:/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Also sign in with email' }));
    await userEvent.type(screen.getByLabelText('Email address'), 'gina@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText(/6-digit code we sent to gina@b.co/), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Add this email' }));
    expect(await screen.findByRole('status')).toHaveTextContent('gina@b.co now signs in to this account');
    expect(await screen.findByText('Signs in with: Email (gina@b.co)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Also sign in with email' })).toBeNull();
    const verify = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/call/v2VerifyEmailEnroll')!;
    expect(JSON.parse(verify[1]!.body as string)).toEqual({ email: 'gina@b.co', code: '123456' });
    expect((verify[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
  });

  it('an address that signs in to another account is refused and nothing changes', async () => {
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(none);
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
    expect(screen.queryByText(/Signs in with:/)).toBeNull();
  });

  it('a mistyped code says so and keeps you signed in (review finding 5)', async () => {
    mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(none);
      if (url === '/api/v1/call/v2StartEmailEnroll') return json(200, { data: { sent: true } });
      if (url === '/api/v1/call/v2VerifyEmailEnroll') return json(400, { error: { details: { code: 'EMAIL_CODE_INVALID' } } });
    });
    const expired = vi.fn();
    addEventListener('trekcents:session-expired', expired);
    app();
    await userEvent.click(await screen.findByRole('button', { name: 'Also sign in with email' }));
    await userEvent.type(screen.getByLabelText('Email address'), 'gina@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    await userEvent.type(await screen.findByLabelText(/6-digit code/), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Add this email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That code isn't valid or has expired.");
    expect(expired).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add this email' })).toBeInTheDocument();
    removeEventListener('trekcents:session-expired', expired);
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
