// Turnstile on the web sign-in (docs/TURNSTILE_PLAN.md step 2): token goes with the start request, once.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const app = () => render(<SessionProvider><RouterProvider router={createTestRouter('/sign-in')} /></SessionProvider>);
type Opts = { callback: (t: string) => void; 'error-callback': () => void };
let opts: Opts;
const turnstile = { render: vi.fn((_el: HTMLElement, o: Opts) => { opts = o; return 'w1'; }), reset: vi.fn(), remove: vi.fn() };
function mockApi(start: () => Response) {
  const fn = vi.fn(async (url: string, _init?: RequestInit) => url === '/api/v1/auth/email/start' ? start() : url === '/api/v1/auth/methods' ? json(200, { data: { email: true } }) : json(401, { error: { details: { code: 'AUTH_REQUIRED' } } }));
  vi.stubGlobal('fetch', fn);
  return fn;
}
const startBody = (fn: ReturnType<typeof mockApi>) => JSON.parse(fn.mock.calls.find((c) => c[0] === '/api/v1/auth/email/start')![1]!.body as string);
beforeEach(() => { setLanguage('en'); vi.clearAllMocks(); (window as unknown as { turnstile?: unknown }).turnstile = turnstile; });
afterEach(() => { delete (window as unknown as { turnstile?: unknown }).turnstile; });

describe('web sign-in human check', () => {
  it('sends the Cloudflare token with the code request, then resets the widget (a token works once)', async () => {
    const fn = mockApi(() => json(200, { data: { sent: true } }));
    app();
    await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    opts.callback('tok-123');
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByLabelText('6-digit code');
    expect(startBody(fn)).toEqual({ email: 'a@b.co', turnstileToken: 'tok-123' });
    expect(turnstile.reset).toHaveBeenCalledWith('w1');
  });

  it('with no token (check failed or blocked) sends the email alone and lets the Worker decide', async () => {
    const fn = mockApi(() => json(200, { data: { sent: true } }));
    app();
    await vi.waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    opts['error-callback']();
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await screen.findByLabelText('6-digit code');
    expect(startBody(fn)).toEqual({ email: 'a@b.co' });
  });

  it.each([
    ['HUMAN_CHECK_NEEDED', 'Please wait for the security check to finish, then try again.'],
    ['HUMAN_CHECK_FAILED', 'The security check did not pass. Try again.'],
  ])('says why when the Worker refuses with %s, and stays on the email step', async (reason, message) => {
    mockApi(() => json(403, { error: { details: { code: 'ACCESS_DENIED', reason } } }));
    app();
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeInTheDocument();
  });
});
