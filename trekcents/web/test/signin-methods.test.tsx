import { cleanup, render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/i18n';
import { SessionProvider } from '../src/auth/session';
import { createTestRouter } from '../src/routes/router';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data } : { error: { details: { code: 'AUTH_REQUIRED' } } }), { status });
function stub(methods: () => Response) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).includes('/auth/methods') ? methods() : json(null, 401)));
}
const app = () => render(<SessionProvider><RouterProvider router={createTestRouter('/sign-in')} /></SessionProvider>);
beforeEach(() => { setLanguage('en'); localStorage.clear(); });
afterEach(cleanup);

describe('sign-in method availability', () => {
  it('hides the email form when email is unavailable', async () => {
    stub(() => json({ email: false, google: true }));
    app();
    await screen.findByRole('link', { name: /Continue with Google/ });
    await vi.waitFor(() => expect(screen.queryByLabelText('Email')).not.toBeInTheDocument());
  });
  it('shows the email form when available', async () => {
    stub(() => json({ email: true, google: true }));
    app();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
  it('links to the published privacy policy', async () => {
    stub(() => json({ email: true, google: true }));
    app();
    expect(await screen.findByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy');
  });
  it('shows the email form if the methods fetch fails', async () => {
    stub(() => { throw new TypeError('network'); });
    app();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
});
