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
const exp1 = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 4, entityType: 'expense', doc: exp1 }, { seq: 5, entityType: 'expense', doc: { ...exp1, expenseId: 'e2', description: 'Taxi', revision: 5, deletedAt: 9 } }], nextSeq: 5, hasMore: false };

type Call = { name: string; body: any };
function mockApi(role: string, onCall: (c: Call, n: number) => Response | Promise<Response>, theFeed: unknown = feed) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(theFeed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c, calls.length); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });


describe('members panel', () => {
  it('adds a person with a stable operationId and shows an invite link once created', async () => {
    const calls = mockApi('owner', (c, n) => (c.name === 'v2AddParticipant' && n === 1 ? json(503, { error: { details: {} } }) : c.name === 'v2CreateInvite' ? ok({ token: 'T'.repeat(22) }) : ok({})));
    await open();
    await userEvent.type(await screen.findByLabelText('Name'), 'Meera');
    await userEvent.click(screen.getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Meera was added.')).toBeInTheDocument();
    expect(calls[1].body).toEqual(calls[0].body);
    expect(calls[0].body).toMatchObject({ displayName: 'Meera', joiningPolicy: 'RETROACTIVE', effectiveFromDate: '2026-01-01' });
    await userEvent.selectOptions(screen.getByLabelText('They can'), 'viewer');
    await userEvent.click(screen.getByRole('button', { name: 'Create invite link' }));
    expect(await screen.findByLabelText('Invite link')).toHaveValue(`${location.origin}/join/${'T'.repeat(22)}`);
    expect(calls[2]).toMatchObject({ name: 'v2CreateInvite', body: { groupId: 'g1', role: 'viewer' } });
  });

  it('a viewer sees no add or invite controls', async () => {
    mockApi('viewer', () => ok({}));
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByRole('button', { name: 'Add person' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create invite link' })).toBeNull();
  });

  const twoLinked = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: person('b', 'u2') } : i)) };

  it('an owner removes access only after confirming; an editor cannot see the control', async () => {
    const calls = mockApi('owner', () => ok({}), twoLinked);
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove access for B' }));
    expect(calls).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Confirm removing B' }));
    expect(await screen.findByText('Access removed.')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ name: 'v2RevokeAccess', body: { groupId: 'g1', targetUid: 'u2' } });
  });

  it('only owners see Remove access', async () => {
    mockApi('editor', () => ok({}), twoLinked);
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByRole('button', { name: /Remove access/ })).toBeNull();
  });

  it('an unlinked account picks "This is me" and only unclaimed people are offered', async () => {
    const unlinked = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'a' ? { ...i, doc: person('a', 'u9') } : i)) };
    const calls = mockApi('viewer', () => ok({}), unlinked);
    await open();
    expect(await screen.findByText('Which person are you?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I am A' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'I am B' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ name: 'v2LinkSelf', body: { groupId: 'g1', participantId: 'b' } });
  });

  it('a linked account is not asked which person it is', async () => {
    mockApi('viewer', () => ok({}));
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByText('Which person are you?')).toBeNull();
  });

  it('turns off the invite link just created', async () => {
    const calls = mockApi('owner', (c) => (c.name === 'v2CreateInvite' ? ok({ token: 'T'.repeat(22), inviteId: 'inv1' }) : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Create invite link' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Turn off this link' }));
    expect(await screen.findByText('The link no longer works.')).toBeInTheDocument();
    expect(calls[1]).toMatchObject({ name: 'v2RevokeInvite', body: { groupId: 'g1', inviteId: 'inv1' } });
    expect(screen.queryByLabelText('Invite link')).toBeNull();
  });
});
