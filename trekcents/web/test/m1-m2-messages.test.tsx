// Web parity for M1 (errors say the specific reason) and M2 (leave, remove and ownership say why and what next).
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';
import { serverMessage } from '../src/routes/ExpenseDialog';
import { reasonMessage } from '../../src/data/session';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const fail = (status: number, code: string, reason?: string) => json(status, { error: { message: 'raw server text', details: { code, ...(reason && { reason }) } } });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b', 'u2') }], nextSeq: 3, hasMore: false };

type Call = { name: string; body: any };
function mockApi(onCall: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && ['v2ListInvites', 'v2ListGuestLinks', 'v2ListSettlementRequests', 'v2ListMembers'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m && m[1] === 'v2ListRequests') return ok({ approvalRequired: false, requests: [] });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '#people';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
const preview = (over: object = {}) => ({ version: 1, currencyCode: 'INR', currencyExponent: 2, targetUid: 'u1', role: 'owner', participantId: 'a', displayName: 'A', balanceMinor: 0, canLeaveNow: false, blockers: [], plan: [], pendingRequestIds: [], candidates: [], ...over });
const approvalBox = () => screen.findByRole('checkbox', { name: 'Ask everyone affected before expenses are changed or deleted' });

beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('M1: errors say the specific reason (web)', () => {
  it('shows the message for details.reason, never the server text', async () => {
    mockApi(() => fail(409, 'PENDING_REQUESTS', 'TRANSFER_WAITING'));
    await open();
    await userEvent.click(await approvalBox());
    expect(await screen.findByText(reasonMessage('TRANSFER_WAITING'))).toBeInTheDocument();
    expect(screen.queryByText(/raw server text/)).toBeNull();
  });

  it('an unknown reason falls back to the code text', () => {
    expect(serverMessage({ status: 403, code: 'ROLE_FORBIDDEN', reason: undefined })).toBe('Your role in this group does not allow this.');
  });

  it('a dropped connection on a change says it may or may not have been saved', async () => {
    mockApi(() => Promise.reject(new TypeError('Failed to fetch')));
    await open();
    await userEvent.click(await approvalBox());
    expect(await screen.findByText(reasonMessage('NOT_CONFIRMED'))).toBeInTheDocument();
  });

  it('a timeout says the same; a write that fails while offline still may have landed; an offline load says offline', () => {
    expect(serverMessage(new DOMException('t', 'TimeoutError'))).toBe(reasonMessage('NOT_CONFIRMED'));
    expect(serverMessage(new TypeError('Failed to fetch'), true)).toBe('Could not save. Check your connection and try again.');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(serverMessage(new TypeError('Failed to fetch'))).toBe(reasonMessage('NOT_CONFIRMED'));
    expect(serverMessage(new TypeError('Failed to fetch'), true)).toMatch(/^You're offline\. This needs internet, and nothing was changed\./);
  });
});

describe('M2: leave, remove and ownership (web)', () => {
  it('the Leave preview lists every blocker, and the balance comes after the open request', async () => {
    mockApi((c) => (c.name === 'v2PreviewMembership'
      ? ok(preview({ balanceMinor: -5000, othersInGroup: 1, blockers: ['OWNER_MUST_TRANSFER', 'PENDING_REQUESTS', 'BALANCE_NOT_ZERO', 'CHANGES_SAVED_COSTS'] }))
      : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    expect(await screen.findByText("You can't leave yet. Do these first:")).toBeInTheDocument();
    expect(screen.getByText('You are the only owner. Make someone else the owner before you leave. They have to accept under Requests.')).toBeInTheDocument();
    expect(screen.getByText(/A request about this person is still waiting for answers\. Finish or cancel it first\. After that, the balance of ₹50\.00 also has to be cleared\./)).toBeInTheDocument();
    expect(screen.getByText(reasonMessage('CHANGES_SAVED_COSTS'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave group' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete group' })).toBeNull();
  });

  it('the only owner with nobody left to hand it to is told so', async () => {
    mockApi((c) => (c.name === 'v2PreviewMembership' ? ok(preview({ othersInGroup: 0, blockers: ['OWNER_MUST_TRANSFER'] })) : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    expect(await screen.findByText("You can't leave yet:")).toBeInTheDocument();
    expect(screen.getByText('Nobody else is in this group now, so there is nobody to hand it to. Invite someone, make them owner, then leave.')).toBeInTheDocument();
  });

  it('the owner alone can delete the group after a second tap, and lands home with the result', async () => {
    const calls = mockApi((c) => (c.name === 'v2PreviewMembership' ? ok(preview({ canDeleteGroup: true, othersInGroup: 0, blockers: ['OWNER_MUST_TRANSFER'] })) : ok({ deleted: true })));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete group' }));
    expect(calls.some((c) => c.name === 'v2DeleteGroup')).toBe(false);
    expect(screen.getByText("Delete this group and everything in it? This can't be undone.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete group' }));
    expect(await screen.findByText('The group was deleted.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2DeleteGroup')?.body).toMatchObject({ groupId: 'g1' });
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Your groups' })).toBeInTheDocument());
  });

  it('a failed delete says why and keeps the sheet', async () => {
    mockApi((c) => (c.name === 'v2PreviewMembership' ? ok(preview({ canDeleteGroup: true, blockers: ['OWNER_MUST_TRANSFER'] })) : fail(409, 'GROUP_HAS_MEMBERS')));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete group' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete group' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/);
    expect(screen.getByRole('button', { name: 'Yes, delete group' })).toBeEnabled();
  });

  it('an owner cannot be removed, and the preview says so', async () => {
    mockApi((c) => (c.name === 'v2PreviewMembership' ? ok(preview({ targetUid: 'u2', participantId: 'b', displayName: 'B', blockers: ['OWNER_NOT_REMOVABLE'] })) : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove access for B' }));
    expect(await screen.findByText("They can't be removed yet:")).toBeInTheDocument();
    expect(screen.getByText(reasonMessage('OWNER_NOT_REMOVABLE'))).toBeInTheDocument();
  });

  it('handing over says it waits for the other person to accept', async () => {
    const calls = mockApi(() => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Make B the owner' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm making B the owner' }));
    expect(await screen.findByText('Sent to B. They become owner once they accept under Requests.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2TransferOwnership')?.body).toMatchObject({ groupId: 'g1', successorUid: 'u2' });
  });
});

describe('M2: the only owner can hand over from the Leave panel (web)', () => {
  const onlyOwner = () => ok(preview({ othersInGroup: 1, blockers: ['OWNER_MUST_TRANSFER'] }));
  it('picks a signed-in member and sends the handover, then says it waits for them to accept', async () => {
    const calls = mockApi((c) => (c.name === 'v2PreviewMembership' ? onlyOwner() : ok({})));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make someone else owner' }));
    expect(screen.getByRole('button', { name: 'Choose a person' })).toBeDisabled();
    // Only B is offered: A is me, and nobody unlinked is in the feed.
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    await userEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(screen.getByText('Make B the owner? They have to accept under Requests. You become an editor once they accept.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Hand over to B' }));
    expect(await screen.findByText('Sent to B. They become owner once they accept under Requests.')).toBeInTheDocument();
    expect(calls.find((c) => c.name === 'v2TransferOwnership')?.body).toMatchObject({ groupId: 'g1', successorUid: 'u2' });
    expect(screen.queryByRole('group', { name: 'Leave this group' })).toBeNull();
  });

  it('a failed handover says why and keeps the panel', async () => {
    mockApi((c) => (c.name === 'v2PreviewMembership' ? onlyOwner() : fail(409, 'CONFLICT')));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave this group' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Make someone else owner' }));
    await userEvent.click(screen.getByRole('radio', { name: 'B' }));
    await userEvent.click(screen.getByRole('button', { name: 'Hand over to B' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hand over to B' })).toBeEnabled();
  });

  it('the Members confirm says the handover is a request they accept', async () => {
    mockApi(() => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Make B the owner' }));
    expect(screen.getByText('Make B the owner? They have to accept under Requests. You become an editor once they accept.')).toBeInTheDocument();
  });
});
