import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = (uid: string) => json(200, { data: { uid, email: 'a@b.co', csrfToken: 'tok' } });

function mockApi(handler: (url: string, init?: RequestInit) => Response) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const app = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
beforeEach(() => { setLanguage('en'); });

describe('link my phone', () => {
  it('sends the 8-digit code with the CSRF token, then reloads the session as the phone account', async () => {
    let linked = false;
    const fetchMock = mockApi((url) => {
      if (url === '/api/v1/auth/session') return session(linked ? 'phone-uid' : 'web-uid');
      if (url === '/api/v1/auth/link') { linked = true; return json(200, { data: { uid: 'phone-uid' } }); }
      return json(404, {});
    });
    app('/link');
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '12345678');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    expect(await screen.findByText('Your phone is linked. Your groups are now here.')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/v1/auth/link')!;
    expect(JSON.parse(call[1]!.body as string)).toEqual({ code: '12345678' });
    expect((call[1]!.headers as Record<string, string>)['X-TrekCents-CSRF']).toBe('tok');
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/v1/auth/session').length).toBeGreaterThan(1);
  });

  it('only accepts digits and keeps the button off until there are eight', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session('web-uid') : json(404, {})));
    app('/link');
    const input = await screen.findByLabelText('8-digit code from your phone');
    await userEvent.type(input, '12ab34');
    expect(input).toHaveValue('1234');
    expect(screen.getByRole('button', { name: 'Link my phone' })).toBeDisabled();
  });

  it('shows a clear message for a bad or expired code', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session('web-uid') : json(404, { error: { details: { code: 'LINK_CODE_INVALID' } } })));
    app('/link');
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '00000000');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That code has expired or was already used. Get a new one on your phone.');
  });

  it('explains when the phone already has a web account', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session('web-uid') : json(409, { error: { details: { code: 'ALREADY_LINKED' } } })));
    app('/link');
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '11111111');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This phone is already linked to a web account.');
  });

  it('2.7: a code refused because codes are retired points to email sign-in', async () => {
    mockApi((url) => (url === '/api/v1/auth/session' ? session('web-uid') : json(400, { error: { details: { code: 'USE_EMAIL_SIGN_IN' } } })));
    app('/link');
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '11111111');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Codes are no longer used to link a phone.');
  });
});
