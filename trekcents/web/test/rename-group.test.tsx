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
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }], nextSeq: 2, hasMore: false };

function mockApi(role: string, fail = false) {
  const calls: { name: string; body: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 1 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && (m[1] === 'v2ListInvites' || m[1] === 'v2ListRequests' || m[1] === 'v2ListMembers')) return json(403, { error: { details: {} } });
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return fail ? json(403, { error: { details: { code: 'ROLE_FORBIDDEN' } } }) : ok({ name: 'x' }); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByRole('heading', { name: 'Goa' });
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('rename group (web)', () => {
  it('only the owner sees Rename group', async () => {
    mockApi('editor'); await open();
    await waitFor(() => expect(screen.getByText(/Your role/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Rename group' })).not.toBeInTheDocument();
  });

  it('the owner renames: Save needs a new, non-empty name and sends the trimmed one', async () => {
    const calls = mockApi('owner'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename group' }));
    const input = screen.getByLabelText('Group name');
    expect(input).toHaveValue('Goa');
    expect(input).toHaveAttribute('maxlength', '60');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.clear(input); await userEvent.type(input, '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.clear(input); await userEvent.type(input, '  Goa 2026 ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual({ name: 'v2RenameGroup', body: { groupId: 'g1', name: 'Goa 2026' } }));
    expect(await screen.findByText('Group renamed. Everyone else is notified.')).toBeInTheDocument();
  });

  it('a refused rename shows an error and keeps the form', async () => {
    mockApi('owner', true); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename group' }));
    await userEvent.type(screen.getByLabelText('Group name'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Group name')).toBeInTheDocument();
  });
});
