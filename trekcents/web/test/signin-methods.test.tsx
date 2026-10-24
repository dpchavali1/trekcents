import { cleanup, render, screen, within } from '@testing-library/react';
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
  it('explains when email is unavailable instead of showing the form', async () => {
    stub(() => json({ email: false }));
    app();
    expect(await screen.findByText("Email sign-in isn't available right now. Try again later.")).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
  });
  it('shows the email form when available', async () => {
    stub(() => json({ email: true }));
    app();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
  it('links to the published privacy policy', async () => {
    stub(() => json({ email: true }));
    app();
    const links = await screen.findAllByRole('link', { name: 'Privacy policy' });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute('href', '/privacy');
  });
  it('has a footer on every page with help, privacy and contact links', async () => {
    stub(() => json({ email: true }));
    app();
    const footer = (await screen.findByRole('contentinfo'));
    expect(within(footer).getByRole('link', { name: 'Help' })).toHaveAttribute('href', '/help');
    expect(within(footer).getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy');
    expect(within(footer).getByRole('link', { name: 'Get the app' })).toHaveAttribute('href', '/get');
    expect(within(footer).getByRole('link', { name: 'Contact us' })).toHaveAttribute('href', 'mailto:support@monisplit.com');
  });
  it('shows the email form if the methods fetch fails', async () => {
    stub(() => { throw new TypeError('network'); });
    app();
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
  });
});
