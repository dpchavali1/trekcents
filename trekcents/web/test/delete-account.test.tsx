import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
let signedIn = true;
beforeEach(() => { signedIn = true; setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mock(del: () => Response) {
  const calls: { name: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return signedIn ? ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' }) : json(401, { error: { details: {} } });
    if (url === '/api/v1/me/groups') return ok([]);
    if (url.endsWith('/v1/call/v2GetProfile')) return ok({ displayName: null });
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); const r = del(); if (r.ok) signedIn = false; return r; }
    return json(404, {});
  }));
  return calls;
}
const open = () => render(<SessionProvider><RouterProvider router={createTestRouter('/account')} /></SessionProvider>);

describe('delete account', () => {
  it('needs the typed word, then clears the session', async () => {
    const calls = mock(() => ok({ deleted: true }));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }));
    const go = screen.getByRole('button', { name: 'Delete account permanently' });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await userEvent.click(go);
    await waitFor(() => expect(screen.getByRole('link', { name: /Sign in to get started/ })).toBeInTheDocument());
    expect(calls).toEqual([{ name: 'v2DeleteAccount', body: { confirm: true } }]);
  });

  it('explains a non-zero balance and stays signed in', async () => {
    mock(() => json(409, { error: { details: { code: 'BALANCE_NOT_ZERO', balanceMinor: 100 } } }));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }));
    await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await userEvent.click(screen.getByRole('button', { name: 'Delete account permanently' }));
    expect(await screen.findByText('Nothing was deleted. You still owe or are owed money in a group. Settle up or leave your groups, then try again.')).toBeInTheDocument();
  });

  it('names the groups with money still open when the server sends them', async () => {
    mock(() => json(409, { error: { details: { code: 'BALANCE_NOT_ZERO', groups: [{ groupId: 'g1', name: 'Goa' }, { groupId: 'g2', name: 'Flat' }] } } }));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my account' }));
    await userEvent.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    await userEvent.click(screen.getByRole('button', { name: 'Delete account permanently' }));
    expect(await screen.findByText('Nothing was deleted. You still owe or are owed money in: Goa, Flat. Settle up or leave those groups, then try again.')).toBeInTheDocument();
  });
});
