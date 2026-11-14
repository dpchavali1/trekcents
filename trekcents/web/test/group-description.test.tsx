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
const person = { participantId: 'a', displayName: 'A', effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid: 'u1', revision: 1 };

function mockApi(role: string, description?: string, fail = false) {
  const calls: { name: string; body: any }[] = [];
  const feed = { items: [{ seq: 1, entityType: 'group', doc: { ...grp, ...(description && { description }) } }, { seq: 2, entityType: 'participant', doc: person }], nextSeq: 2, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 1 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && (m[1] === 'v2ListInvites' || m[1] === 'v2ListRequests' || m[1] === 'v2ListMembers')) return json(403, { error: { details: {} } });
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return fail ? json(403, { error: { details: { code: 'ROLE_FORBIDDEN' } } }) : ok({ description: null }); }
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

describe('group description (web)', () => {
  it('everyone sees it under the name; only the owner can edit it', async () => {
    mockApi('editor', 'Dec 12-16\nbeach week'); await open();
    expect(await screen.findByTestId('group-description')).toHaveTextContent('Dec 12-16 beach week');
    expect(screen.queryByRole('button', { name: 'Edit description' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a description' })).not.toBeInTheDocument();
  });

  it('the owner adds one: trimmed lines are sent, and nobody is told', async () => {
    const calls = mockApi('owner'); await open();
    expect(screen.queryByTestId('group-description')).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a description' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Description'), '  Dec 12-16 {Enter}  beach week ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual({ name: 'v2SetGroupDescription', body: { groupId: 'g1', description: 'Dec 12-16\nbeach week' } }));
    expect(await screen.findByText('Description saved. Everyone in the group sees it.')).toBeInTheDocument();
  });

  it('more than 3 lines is refused before sending', async () => {
    const calls = mockApi('owner'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a description' }));
    await userEvent.type(screen.getByLabelText('Description'), 'a{Enter}b{Enter}c{Enter}d');
    expect(screen.getByRole('alert')).toHaveTextContent('Keep it to 3 short lines, at most 200 characters.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(calls.some((c) => c.name === 'v2SetGroupDescription')).toBe(false);
  });

  it('emptying it removes the description (sends null); unchanged text cannot be saved', async () => {
    const calls = mockApi('owner', 'Beach week'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit description' }));
    const box = screen.getByLabelText('Description');
    expect(box).toHaveValue('Beach week');
    await userEvent.type(box, '  ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.clear(box);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toContainEqual({ name: 'v2SetGroupDescription', body: { groupId: 'g1', description: null } }));
    expect(await screen.findByText('Description removed.')).toBeInTheDocument();
  });

  it('a refused save shows the reason and keeps the form', async () => {
    mockApi('owner', undefined, true); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add a description' }));
    await userEvent.type(screen.getByLabelText('Description'), 'Beach week');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Description')).toHaveValue('Beach week');
  });
});
