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
let listResponse: unknown = [];
let membersResponse: unknown = null;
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
    if (m && m[1] === 'v2ListInvites') return ok(listResponse);
    if (m && m[1] === 'v2ListMembers') return membersResponse ? ok(membersResponse) : json(403, { error: { details: {} } });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c, calls.length); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { listResponse = []; membersResponse = null; setLanguage('en'); clearStores(); });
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

  it('renames a person once, with expectedRevision and a stable operationId', async () => {
    const calls = mockApi('editor', (c, n) => (n === 1 ? json(503, { error: { details: {} } }) : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Rename B' }));
    const box = screen.getByLabelText('Name', { selector: 'input[value="B"]' });
    await userEvent.clear(box); await userEvent.type(box, 'Bhanu');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name changed.')).toBeInTheDocument();
    expect(calls[0]).toMatchObject({ name: 'v2UpdateParticipant', body: { groupId: 'g1', participantId: 'b', expectedRevision: 1, displayName: 'Bhanu' } });
    expect(calls[1].body.operationId).toBe(calls[0].body.operationId);
  });

  it('lists active invite links and turns an older one off; viewers do not load them', async () => {
    const now = Date.now();
    const list = [
      { inviteId: 'i1', role: 'editor', mine: true, createdAt: now - 1000, expiresAt: now + 86400000, maxUses: 10, uses: 2, revokedAt: null },
      { inviteId: 'i2', role: 'viewer', mine: false, createdAt: now - 1000, expiresAt: now + 86400000, maxUses: 10, uses: 0, revokedAt: now },
    ];
    listResponse = list;
    const calls = mockApi('owner', () => ok({}));
    await open();
    expect(await screen.findByText(/2 of 10 used/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Turn off link created/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: /Turn off link created/ }));
    await waitFor(() => expect(calls.some((c) => c.name === 'v2RevokeInvite' && c.body.inviteId === 'i1')).toBe(true));
  });

  it('viewers never request the invite list', async () => {
    listResponse = [{ inviteId: 'i1', role: 'editor', mine: true, createdAt: 1, expiresAt: Date.now() + 1e6, maxUses: 10, uses: 0, revokedAt: null }];
    mockApi('viewer', () => ok({}));
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByText('Active invite links')).toBeNull();
  });

  it('shows the get-started steps until the first expense exists', async () => {
    const empty = { ...feed, items: feed.items.filter((i) => i.entityType !== 'expense') };
    mockApi('owner', () => ok({}), empty);
    await open();
    expect(await screen.findByText('Get started')).toBeInTheDocument();
  });

  it('hides the get-started steps once there is an expense', async () => {
    mockApi('owner', () => ok({}));
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByText('Get started')).toBeNull();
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

  describe('claim trust (owner)', () => {
    const roster = (extra: object = {}) => ({ claimApproval: false, members: [
      { uid: 'u1', role: 'owner', joinedAt: 0, linkedParticipantId: 'a', pendingParticipantId: null },
      { uid: 'u2', role: 'editor', joinedAt: 86400000, linkedParticipantId: null, pendingParticipantId: 'b' },
      { uid: 'u3', role: 'viewer', joinedAt: 172800000, linkedParticipantId: null, pendingParticipantId: null }], ...extra });

    it('approves a pending claim and rejects it with the right target', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}));
      await open();
      await userEvent.click(await screen.findByRole('button', { name: 'Approve request for B' }));
      expect(await screen.findByText('Claim approved.')).toBeInTheDocument();
      expect(calls[0]).toMatchObject({ name: 'v2ResolveClaim', body: { groupId: 'g1', targetUid: 'u2', approve: true } });
      await userEvent.click(screen.getByRole('button', { name: 'Reject request for B' }));
      await screen.findByText('Claim rejected.');
      expect(calls[1].body).toMatchObject({ targetUid: 'u2', approve: false });
    });

    it('assigns an unlinked member to an unclaimed person', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}));
      await open();
      const pick = await screen.findByLabelText('Member who joined 1970-01-03 (viewer)');
      expect(screen.getByRole('button', { name: 'Assign member who joined 1970-01-03' })).toBeDisabled();
      await userEvent.selectOptions(pick, 'b');
      await userEvent.click(screen.getByRole('button', { name: 'Assign member who joined 1970-01-03' }));
      await screen.findByText('Linked.');
      expect(calls[0]).toMatchObject({ name: 'v2SetLink', body: { groupId: 'g1', targetUid: 'u3', participantId: 'b' } });
    });

    it('turns the approval setting on', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}));
      await open();
      await userEvent.click(await screen.findByLabelText('Owner approves who is who'));
      await screen.findByText('Claims now need your approval.');
      expect(calls[0]).toMatchObject({ name: 'v2SetClaimApproval', body: { groupId: 'g1', enabled: true } });
    });

    it('unlinks a claimed person', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}), { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: person('b', 'u2') } : i)) });
      await open();
      await userEvent.click(await screen.findByRole('button', { name: 'Unlink B' }));
      await screen.findByText('Unlinked.');
      expect(calls[0]).toMatchObject({ name: 'v2SetLink', body: { targetUid: 'u2', participantId: null } });
    });

    it('creates an invite for one person', async () => {
      const calls = mockApi('owner', (c) => (c.name === 'v2CreateInvite' ? ok({ token: 'T'.repeat(22), inviteId: 'i1' }) : ok({})));
      await open();
      await userEvent.selectOptions(await screen.findByLabelText('Invite for'), 'b');
      await userEvent.click(screen.getByRole('button', { name: 'Create invite link' }));
      expect(await screen.findByText(/works once, for B/)).toBeInTheDocument();
      expect(calls[0]).toMatchObject({ name: 'v2CreateInvite', body: { groupId: 'g1', participantId: 'b' } });
    });

    it('editors and viewers never load or see the trust controls', async () => {
      membersResponse = roster();
      const calls = mockApi('editor', () => ok({}));
      await open(); await screen.findByText('Lunch');
      expect(screen.queryByText('Who is who')).toBeNull();
      expect(screen.queryByLabelText('Invite for')).toBeNull();
      expect(calls.some((c) => c.name === 'v2ListMembers')).toBe(false);
    });

    it('a pending self-claim tells the person to wait', async () => {
      const unlinked = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'a' ? { ...i, doc: person('a', 'u9') } : i)) };
      mockApi('viewer', () => ok({ revision: 2, doc: { pendingParticipantId: 'b' } }), unlinked);
      await open();
      await userEvent.click(await screen.findByRole('button', { name: 'I am B' }));
      expect(await screen.findByText('Waiting for the owner to approve.')).toBeInTheDocument();
    });
  });
});
