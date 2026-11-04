import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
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
let requestsResponse: unknown = null;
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
    if (m && m[1] === 'v2ListRequests') return requestsResponse ? ok(requestsResponse) : json(403, { error: { details: {} } });
    if (m && ['v2ListGuestLinks', 'v2ListSettlementRequests'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m && m[1] === 'v2ListMembers') return membersResponse ? ok(membersResponse) : json(403, { error: { details: {} } });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c, calls.length); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '#people';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { listResponse = []; requestsResponse = null; membersResponse = null; setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });


describe('members panel', () => {
  it('shows a policy toggle immediately and restores its previous state if the server refuses it', async () => {
    requestsResponse = { approvalRequired: false, requests: [] };
    let release!: () => void;
    const calls = mockApi('owner', () => new Promise<Response>(resolve => { release = () => resolve(json(503, { error: { details: {} } })); }));
    await open();
    const checkbox = await screen.findByRole('checkbox', { name: 'Ask everyone affected before expenses are changed or deleted' });
    await userEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();
    release();
    await screen.findByText(/Could not save/);
    expect(checkbox).not.toBeChecked();
    expect(calls[0]).toMatchObject({ name: 'v2SetApprovalRequired', body: { enabled: true } });
  });
  it('can add a prospective participant without sharing previous expenses', async () => {
    const calls = mockApi('owner', () => ok({}));
    await open();
    await userEvent.type(await screen.findByLabelText('Name'), 'Meera');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Share earlier costs too' }));
    await userEvent.clear(screen.getByLabelText('Joining day'));
    await userEvent.type(screen.getByLabelText('Joining day'), '2026-03-01');
    await userEvent.click(screen.getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Meera was added.')).toBeInTheDocument();
    expect(calls[0].body).toMatchObject({ joiningPolicy: 'PROSPECTIVE', effectiveFromDate: '2026-03-01' });
  });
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

  it('adding a person that needs approval files a participant-change request with the same ids', async () => {
    const calls = mockApi('editor', (c) => (c.name === 'v2AddParticipant' ? json(400, { error: { details: { code: 'APPROVAL_REQUIRED' } } }) : ok({})));
    await open();
    await userEvent.type(await screen.findByLabelText('Name'), 'Carol');
    await userEvent.click(screen.getByRole('button', { name: 'Add person' }));
    expect(await screen.findByText('Sent for approval. Everyone affected will be asked.')).toBeInTheDocument();
    const names = calls.map((c) => c.name);
    expect(names).toContain('v2RequestParticipantChange');
    const add = calls.find((c) => c.name === 'v2AddParticipant')!.body;
    const req = calls.find((c) => c.name === 'v2RequestParticipantChange')!.body;
    expect(req).toMatchObject({ kind: 'add', groupId: 'g1', operationId: add.operationId, participant: { participantId: add.participantId, displayName: 'Carol' } });
  });

  it('a viewer sees no add or invite controls', async () => {
    mockApi('viewer', () => ok({}));
    await open(); await screen.findByText('Lunch');
    expect(screen.queryByRole('button', { name: 'Add person' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create invite link' })).toBeNull();
  });

  const twoLinked = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: person('b', 'u2') } : i)) };

  it('an owner removes a settled member only after the preview, with v2RemoveMember', async () => {
    const calls = mockApi('owner', (c) => c.name === 'v2PreviewMembership' ? ok({ version: 1, currencyCode: 'INR', currencyExponent: 2, targetUid: 'u2', role: 'editor', participantId: 'b', displayName: 'B', balanceMinor: 0, canLeaveNow: true, blockers: [], plan: [], pendingRequestIds: [], candidates: [] }) : ok({}), twoLinked);
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove access for B' }));
    expect(calls.filter((c) => c.name === 'v2RemoveMember')).toHaveLength(0);
    expect(await screen.findByText('B has no balance in this group.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('B was removed.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2RemoveMember')).toMatchObject({ body: { groupId: 'g1', targetUid: 'u2' } });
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

    it('proposes an unclaimed person to an unlinked member, who must accept it', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}));
      await open();
      const pick = await screen.findByLabelText('Member who joined 1970-01-03 (viewer)');
      expect(screen.getByRole('button', { name: 'Assign member who joined 1970-01-03' })).toBeDisabled();
      await userEvent.selectOptions(pick, 'b');
      await userEvent.click(screen.getByRole('button', { name: 'Assign member who joined 1970-01-03' }));
      await screen.findByText('Sent. They need to accept it.');
      expect(calls[0]).toMatchObject({ name: 'v2SetLink', body: { groupId: 'g1', targetUid: 'u3', participantId: 'b' } });
    });

    it('shows its own proposal as waiting on the member, offering only withdrawal', async () => {
      membersResponse = roster({ members: [
        { uid: 'u1', role: 'owner', joinedAt: 0, linkedParticipantId: 'a', pendingParticipantId: null },
        { uid: 'u3', role: 'viewer', joinedAt: 172800000, linkedParticipantId: null, pendingParticipantId: 'b', pendingProposedBy: 'u1' }] });
      const calls = mockApi('owner', () => ok({}));
      await open();
      expect(await screen.findByText(/Waiting for a member to accept being B\./)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Approve request for B' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Withdraw suggestion for B' }));
      await screen.findByText('Suggestion withdrawn.');
      expect(calls[0]).toMatchObject({ name: 'v2ResolveClaim', body: { targetUid: 'u3', approve: false } });
    });

    it('turns the approval setting on', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}));
      await open();
      await userEvent.click(await screen.findByLabelText('Owner approves account matches'));
      await screen.findByText('Claims now need your approval.');
      expect(calls[0]).toMatchObject({ name: 'v2SetClaimApproval', body: { groupId: 'g1', enabled: true } });
    });

    it('unlinks a claimed person', async () => {
      membersResponse = roster();
      const calls = mockApi('owner', () => ok({}), { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: person('b', 'u2') } : i)) });
      await open();
      await userEvent.click(await screen.findByRole('button', { name: 'Disconnect account from B' }));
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

    it('editors and viewers never see the trust controls', async () => {
      membersResponse = roster();
      mockApi('editor', () => ok({}));
      await open(); await screen.findByText('Lunch');
      expect(screen.queryByText('Matching people to accounts')).toBeNull();
      expect(screen.queryByLabelText('Invite for')).toBeNull();
    });

    it('a member accepts or declines an owner\'s proposal', async () => {
      const unlinked = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'a' ? { ...i, doc: person('a', 'u9') } : i)) };
      membersResponse = { claimApproval: true, members: [{ uid: 'u1', role: 'editor', joinedAt: 0, linkedParticipantId: null, pendingParticipantId: 'b', pendingProposedBy: 'u9' }] };
      const calls = mockApi('editor', () => ok({ revision: 2, doc: {} }), unlinked);
      await open();
      expect(await screen.findByText('The owner says you are B. Is that right?')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'I am B' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Yes, that’s me' }));
      await screen.findByText('Linked.');
      expect(calls[0]).toMatchObject({ name: 'v2LinkSelf', body: { groupId: 'g1', participantId: 'b' } });
      await userEvent.click(screen.getByRole('button', { name: 'Not me' }));
      await screen.findByText('Declined.');
      expect(calls[1]).toMatchObject({ name: 'v2LinkSelf', body: { participantId: null } });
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

const preview = (over: object = {}) => ({ version: 7, currencyCode: 'INR', currencyExponent: 2, targetUid: 'u2', role: 'editor', participantId: 'b', displayName: 'B', balanceMinor: -5000, canLeaveNow: false, blockers: ['BALANCE_NOT_ZERO'], plan: [{ from: 'b', to: 'a', amountMinor: 5000, fromName: 'B', toName: 'A' }], pendingRequestIds: [], candidates: [{ participantId: 'a', displayName: 'A', hasAccount: true }, { participantId: 'c', displayName: 'C', hasAccount: false }], ...over });
const linked2 = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: person('b', 'u2') } : i)) };

describe('membership resolution', () => {
  it('shows who owes whom and proposes a transfer to the chosen recipient with the preview version', async () => {
    const calls = mockApi('owner', (c) => c.name === 'v2PreviewMembership' ? ok(preview()) : ok({}), linked2);
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove access for B' }));
    expect(await screen.findByText('B owes ₹50.00.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /Transfer to others/ }));
    expect(screen.getByRole('button', { name: 'Ask to remove' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'C' }));
    expect(screen.getByRole('list', { name: 'Entries that will be recorded' })).toHaveTextContent('B pays C');
    await userEvent.click(screen.getByRole('button', { name: 'Ask to remove' }));
    expect(await screen.findByText('Sent for approval. Everyone affected will be asked.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2ProposeResolution')?.body).toMatchObject({ groupId: 'g1', targetUid: 'u2', method: 'TRANSFER', recipientParticipantIds: ['c'], version: 7 });
  });

  it('explains the blocker when the only owner tries to leave', async () => {
    mockApi('owner', (c) => c.name === 'v2PreviewMembership' ? ok(preview({ targetUid: 'u1', participantId: 'a', displayName: 'A', balanceMinor: 0, blockers: ['OWNER_MUST_TRANSFER'] })) : ok({}), linked2);
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    expect(await screen.findByText(/only owner/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave group' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask to leave' })).toBeNull();
  });

  const req = (over: object) => ({ requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_DELETE', subjectId: 'e1', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 2, resolvedAt: null, payload: { summary: { description: 'Lunch', amountMinor: 1000, expenseDate: '2026-02-01' } }, votes: [{ uid: 'u1', vote: null }, { uid: 'u2', vote: 'approve' }], ...over });

  it('lists a request needing my vote and sends the approval', async () => {
    requestsResponse = { approvalRequired: true, requests: [req({}), req({ requestId: 'r2', requestedBy: 'u1', kind: 'OWNER_TRANSFER', subjectId: 'u2', payload: {} , votes: [{ uid: 'u1', vote: 'approve' }, { uid: 'u2', vote: null }] }), req({ requestId: 'r3', status: 'rejected' })] };
    const calls = mockApi('owner', () => ok({}), linked2);
    await open();
    expect(await screen.findByLabelText('1 waiting for your vote')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Ask everyone affected/ })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: /^Approve: Delete expense: Lunch/ }));
    await waitFor(() => expect(calls.find((c) => c.name === 'v2RespondToRequest')).toBeDefined());
    expect(calls.find((c) => c.name === 'v2RespondToRequest')?.body).toMatchObject({ requestId: 'r1', approve: true });
    expect(screen.getByRole('button', { name: /^Cancel request: Make B the owner/ })).toBeInTheDocument();
  });

  it('sends an expense edit as a request when approval is required', async () => {
    const calls = mockApi('editor', (c) => c.name === 'v2UpdateExpense' ? json(409, { error: { details: { code: 'APPROVAL_REQUIRED' } } }) : ok({}));
    await open();
    await userEvent.click(await screen.findByRole('tab', { name: 'Expenses' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Sent for approval. Everyone affected will be asked.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2RequestExpenseChange')?.body).toMatchObject({ groupId: 'g1', kind: 'update', expenseId: 'e1', expectedRevision: 3 });
  });

  it('sends an expense delete as a request when approval is required', async () => {
    const calls = mockApi('editor', (c) => c.name === 'v2DeleteExpense' ? json(409, { error: { details: { code: 'APPROVAL_REQUIRED' } } }) : ok({}));
    await open();
    await userEvent.click(await screen.findByRole('tab', { name: 'Expenses' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete expense' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Sent for approval. Everyone affected will be asked.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2RequestExpenseChange')?.body).toMatchObject({ kind: 'delete', expenseId: 'e1', expectedRevision: 3 });
  });

  it('shows people who left as former members and keeps them out of pickers', async () => {
    const left = { ...feed, items: feed.items.map((i) => (i.entityType === 'participant' && (i.doc as { participantId: string }).participantId === 'b' ? { ...i, doc: { ...person('b'), leftDate: '2026-03-01' } } : i)) };
    mockApi('editor', () => ok({}), left);
    await open();
    expect(await screen.findByText('Former member')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    const payer = within(await screen.findByRole('dialog')).getByLabelText('Paid by');
    expect(Array.from((payer as HTMLSelectElement).options).map((o) => o.text)).not.toContain('B');
  });
});
