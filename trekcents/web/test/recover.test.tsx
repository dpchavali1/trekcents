import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = () => json(200, { data: { uid: 'web-uid', email: 'a@b.co', csrfToken: 'tok' } });
function mockApi(handler: (url: string, init?: RequestInit) => Response) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
beforeEach(() => { setLanguage('en'); });

describe('recover on a new phone', () => {
  it('asks for a code with the CSRF token and shows it grouped, with its lifetime', async () => {
    const fetchMock = mockApi((url) => {
      if (url === '/api/v1/auth/session') return session();
      if (url === '/api/v1/auth/recovery-code') return json(200, { data: { code: '12345678', expiresAt: Date.now() + 300_000 } });
      return json(404, {});
    });
    app('/recover');
    await userEvent.click(await screen.findByRole('button', { name: 'Get a recovery code' }));
    expect(await screen.findByText('1234 5678')).toBeInTheDocument();
    expect(screen.getByText(/within 5 minutes/)).toBeInTheDocument();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/auth/recovery-code')!;
    expect((call[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
  });

  it('explains what recovery does before a code is made', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session() : json(404, {})));
    app('/recover');
    expect(await screen.findByText(/stops working on any other phone/)).toBeInTheDocument();
  });

  it('shows a calm message when too many codes were requested', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session() : json(429, { error: { details: { code: 'RATE_LIMITED' } } })));
    app('/recover');
    await userEvent.click(await screen.findByRole('button', { name: 'Get a recovery code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries');
  });

  it('2.7: an account with email sign-in is told to sign in with it on the new phone, and offered no code', async () => {
    mockApi((url) => (url === '/api/v1/auth/session'
      ? json(200, { data: { uid: 'web-uid', email: 'a@b.co', csrfToken: 'tok', methods: { email: 'a@b.co', providers: ['email'] } } })
      : json(404, {})));
    app('/recover');
    expect(await screen.findByText(/This account signs in with a@b\.co\. On the new phone, open Settings, choose "Sign in with email"/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Get a recovery code' })).not.toBeInTheDocument();
  });

  it('2.7: a refused code (codes retired) points to adding email sign-in', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session() : json(400, { error: { details: { code: 'USE_EMAIL_SIGN_IN' } } })));
    app('/recover');
    await userEvent.click(await screen.findByRole('button', { name: 'Get a recovery code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Recovery codes are no longer used');
  });

  it('sends signed-out visitors to sign in', async () => {
    mockApi(() => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } }));
    app('/recover');
    expect(await screen.findByRole('heading', { name: 'A clearer way to share the cost.' })).toBeInTheDocument();
  });
});
