import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { MembershipSheet } from '../../src/features/groups/MembershipSheet';
import { RequestsSheet } from '../../src/features/groups/RequestsSheet';

const preview = (o: object = {}) => ({
  version: 3, currencyCode: 'INR', currencyExponent: 2, targetUid: 'u1', role: 'editor', participantId: 'a', displayName: 'A',
  balanceMinor: -1000, canLeaveNow: false, blockers: ['BALANCE_NOT_ZERO'], pendingRequestIds: [],
  plan: [{ from: 'a', to: 'b', amountMinor: 1000, fromName: 'A', toName: 'B' }], candidates: [{ participantId: 'b', displayName: 'B', hasAccount: true }], ...o,
});
const noop = jest.fn();
const sheet = (h: Awaited<ReturnType<typeof makeApp>>) =>
  render(<MembershipSheet groupId="g1" role="editor" target={{ uid: null, name: 'You' }} onClose={noop} onLeft={noop} onChanged={noop} onOpenRequests={noop} onTransferOwnership={noop} />, { wrapper: h.wrapper });

test('leaving with a balance previews it and proposes a resolution with the preview version', async () => {
  const calls: { name: string; data: any }[] = [];
  const h = await makeApp({ call: async (name, data) => { calls.push({ name, data: data as any }); return name === 'v2PreviewMembership' ? preview() : { status: 'pending' }; } });
  await sheet(h);
  expect(await screen.findByText('A owes the group ₹10.00.')).toBeTruthy();
  expect(screen.getByText('A pays B ₹10.00')).toBeTruthy();
  await userEvent.setup().press(await screen.findByTestId('resolution-send'));
  await waitFor(() => expect(calls.some((c) => c.name === 'v2ProposeResolution')).toBe(true));
  expect(calls.find((c) => c.name === 'v2ProposeResolution')!.data).toMatchObject({ groupId: 'g1', targetUid: 'u1', method: 'SETTLE', version: 3 });
  expect(await screen.findByText(/Sent for approval/)).toBeTruthy();
});

test('a sole owner is told to hand over ownership', async () => {
  const h = await makeApp({ call: async () => preview({ balanceMinor: 0, blockers: ['OWNER_MUST_TRANSFER'], plan: [] }) });
  await sheet(h);
  expect(await screen.findByTestId('membership-transfer')).toBeTruthy();
  expect(screen.queryByTestId('membership-confirm')).toBeNull();
});

test('an owner alone in the group can delete it instead of leaving', async () => {
  const calls: string[] = [];
  const h = await makeApp({ call: async (name) => {
    calls.push(name);
    return name === 'v2PreviewMembership' ? preview({ role: 'owner', balanceMinor: 0, blockers: ['OWNER_MUST_TRANSFER'], plan: [], canDeleteGroup: true, othersInGroup: 0 }) : { deleted: true };
  } });
  await sheet(h);
  expect(await screen.findByText(/You're the only one in this group/)).toBeTruthy();
  expect(screen.queryByTestId('membership-transfer')).toBeNull();
  const user = userEvent.setup();
  await user.press(screen.getByTestId('membership-delete'));
  expect(calls).not.toContain('v2DeleteGroup'); // the first tap only asks
  await user.press(await screen.findByTestId('membership-delete-confirm'));
  await waitFor(() => expect(calls).toContain('v2DeleteGroup'));
  expect(await screen.findByText('The group was deleted.')).toBeTruthy();
});

test('after deleting, the app refreshes only once the user leaves, so the message is not unmounted', async () => {
  const changed = jest.fn();
  const onLeft = jest.fn();
  const h = await makeApp({ call: async (name) =>
    name === 'v2PreviewMembership' ? preview({ role: 'owner', balanceMinor: 0, blockers: ['OWNER_MUST_TRANSFER'], plan: [], canDeleteGroup: true, othersInGroup: 0 }) : { deleted: true } });
  const sync = jest.spyOn(h.app, 'sync');
  await render(<MembershipSheet groupId="g1" role="owner" target={{ uid: null, name: 'You' }} onClose={noop} onLeft={onLeft} onChanged={changed} onOpenRequests={noop} onTransferOwnership={noop} />, { wrapper: h.wrapper });
  const user = userEvent.setup();
  await user.press(await screen.findByTestId('membership-delete'));
  await user.press(await screen.findByTestId('membership-delete-confirm'));
  expect(await screen.findByText('The group was deleted.')).toBeTruthy();
  expect(changed).not.toHaveBeenCalled();
  expect(sync).not.toHaveBeenCalled();
  await user.press(screen.getByTestId('membership-done'));
  expect(onLeft).toHaveBeenCalled();
  expect(changed).toHaveBeenCalled();
});

test('a delete retried after a lost answer (server says ACCESS_DENIED) still removes the phone copy', async () => {
  const h = await makeApp({ call: async () => {
    throw Object.assign(new Error('x'), { code: 'functions/permission-denied', details: { code: 'ACCESS_DENIED' } });
  } });
  expect(await h.app.groups.activeGroupIds('u1')).toContain('g1');
  const r = await h.app.actions.deleteGroup('g1');
  expect(r.ok).toBe(true);
  expect(await h.app.groups.activeGroupIds('u1')).not.toContain('g1');
});

test('every blocker is listed at once, with what comes next', async () => {
  const h = await makeApp({ call: async () => preview({ blockers: ['PENDING_REQUESTS', 'BALANCE_NOT_ZERO', 'CHANGES_SAVED_COSTS'] }) });
  await sheet(h);
  expect(await screen.findByText("You can't leave yet. Do these first:")).toBeTruthy();
  expect(screen.getByText('After that, the balance of ₹10.00 also has to be cleared.')).toBeTruthy();
  expect(screen.getByTestId('membership-saved-costs')).toBeTruthy();
  expect(screen.queryByTestId('membership-confirm')).toBeNull();
});

test('the server refusal says the specific reason', async () => {
  const h = await makeApp({ call: async (name) => {
    if (name === 'v2PreviewMembership') return preview({ balanceMinor: 0, blockers: [], canLeaveNow: true, plan: [] });
    throw Object.assign(new Error('x'), { code: 'functions/failed-precondition', details: { code: 'INVALID_ARGUMENT', reason: 'CHANGES_SAVED_COSTS' } });
  } });
  await sheet(h);
  await userEvent.setup().press(await screen.findByTestId('membership-confirm'));
  expect(await screen.findByText(/would change how some saved expenses are split/)).toBeTruthy();
});

test('requests: approve what needs my vote, cancel what I started', async () => {
  const calls: string[] = [];
  const list = {
    approvalRequired: true,
    requests: [
      { requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_DELETE', subjectId: 'e', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null, payload: { summary: { description: 'Dinner', amountMinor: 500, expenseDate: '2026-10-02' } }, votes: [{ uid: 'u1', vote: null }] },
      { requestId: 'r2', groupId: 'g1', kind: 'OWNER_TAKEOVER', subjectId: 'u1', requestedBy: 'u1', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null, payload: {}, votes: [{ uid: 'u2', vote: null }] },
    ],
  };
  const h = await makeApp({ call: async (name) => { calls.push(name); return name === 'v2ListRequests' ? list : {}; } });
  const requests = { list, error: null, reload: async () => undefined, needsVote: 1, pending: 2 } as any;
  await render(<RequestsSheet requests={requests} currencyCode="INR" onClose={noop} onChanged={noop} />, { wrapper: h.wrapper });
  const user = userEvent.setup();
  await user.press(await screen.findByTestId('approve-r1'));
  expect(await screen.findByText('Your approval is recorded. It still waits for the others to answer.')).toBeTruthy();
  await user.press(await screen.findByTestId('cancel-r2'));
  await waitFor(() => expect(calls).toEqual(['v2RespondToRequest', 'v2CancelRequest']));
  expect(await screen.findByText('Request cancelled. Nothing was changed.')).toBeTruthy();
});

test('an approval the server closes as stale says nothing was changed', async () => {
  const list = {
    approvalRequired: true,
    requests: [{ requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_DELETE', subjectId: 'e', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null, payload: { summary: { description: 'Dinner', amountMinor: 500, expenseDate: '2026-10-02' } }, votes: [{ uid: 'u1', vote: null }] }],
  };
  const h = await makeApp({ call: async (name) => (name === 'v2RespondToRequest' ? { ...list.requests[0], status: 'stale' } : list) });
  const requests = { list, error: null, reload: async () => undefined, needsVote: 1, pending: 1 } as any;
  await render(<RequestsSheet requests={requests} currencyCode="INR" onClose={noop} onChanged={noop} />, { wrapper: h.wrapper });
  await userEvent.setup().press(await screen.findByTestId('approve-r1'));
  expect(await screen.findByText('That request no longer applies because the group changed since it was made, so nothing was changed.')).toBeTruthy();
});

test('requests show the proposed expense values, per-person effects and the ownership successor', async () => {
  const snap = (o: object = {}) => ({ description: 'Lunch', amountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', rate: '1', payerParticipantId: 'a', expenseDate: '2026-02-01', splitMode: 'AUTO_ELIGIBLE', splitIds: ['a', 'b'], receiptId: null, ...o });
  const base = { groupId: 'g1', subjectId: 'e', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null, votes: [{ uid: 'u1', vote: null }] };
  const list = {
    approvalRequired: true,
    requests: [
      { ...base, requestId: 'r1', kind: 'EXPENSE_UPDATE', payload: { summary: { description: 'Lunch', amountMinor: 1000, expenseDate: '2026-02-01' }, review: {
        before: snap(), after: snap({ description: 'Big bill', amountMinor: 100000, originalAmountMinor: 100000, payerParticipantId: 'b' }),
        names: { a: 'Asha', b: 'Bala' }, effects: [{ participantId: 'a', shareDeltaMinor: 0, balanceDeltaMinor: -99000 }] } } },
      { ...base, requestId: 'r2', kind: 'OWNER_TRANSFER', subjectId: 'u9', payload: { successorUid: 'u9', successorName: 'Bala' } },
    ],
  };
  const h = await makeApp({ call: async () => list });
  const requests = { list, error: null, reload: async () => undefined, needsVote: 2, pending: 2 } as any;
  await render(<RequestsSheet requests={requests} currencyCode="INR" onClose={noop} onChanged={noop} />, { wrapper: h.wrapper });
  expect(await screen.findByText('Description: Lunch → Big bill')).toBeTruthy();
  expect(screen.getByText('Amount: ₹10.00 → ₹1,000.00')).toBeTruthy();
  expect(screen.getByText('Paid by: Asha → Bala')).toBeTruthy();
  expect(screen.getByText('Asha: share +₹0.00, balance −₹990.00')).toBeTruthy();
  expect(screen.getByText('Hand over ownership to Bala')).toBeTruthy();
});

test('claimed-repayment and restore requests render with sensible copy; the receiver can confirm; a closed request is friendly', async () => {
  const base = { groupId: 'g1', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null, votes: [{ uid: 'u1', vote: null }] };
  const list = {
    approvalRequired: false,
    requests: [
      { ...base, requestId: 'r1', kind: 'EXPENSE_CREATE', subjectId: 'x', payload: {
        expense: { payerParticipantId: 'b', explicitParticipantIds: ['a'], originalAmountMinor: 10000 }, names: { a: 'Asha', b: 'Bala' },
        summary: { description: 'Paid', amountMinor: 10000, expenseDate: '2026-02-01' }, bound: 10000, threshold: 1 } },
      { ...base, requestId: 'r2', kind: 'EXPENSE_RESTORE', subjectId: 'e', payload: { expenseId: 'e', expectedRevision: 2, summary: { description: 'Dinner', amountMinor: 500, expenseDate: '2026-02-01' } } },
    ],
  };
  const reload = jest.fn(async () => undefined);
  const h = await makeApp({ call: async (name) => { if (name === 'v2RespondToRequest') throw Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'REQUEST_CLOSED' } }); return {}; } });
  const requests = { list, error: null, reload, needsVote: 2, pending: 2 } as any;
  await render(<RequestsSheet requests={requests} currencyCode="INR" onClose={noop} onChanged={noop} />, { wrapper: h.wrapper });
  expect(await screen.findByText('Bala says they paid Asha')).toBeTruthy();
  expect(screen.getByText('Waiting for Asha to confirm')).toBeTruthy();
  expect(screen.getByText('Restore “Dinner”')).toBeTruthy();
  await userEvent.setup().press(screen.getByTestId('approve-r1'));
  expect(await screen.findByText('This request is no longer active.')).toBeTruthy();
  expect(reload).toHaveBeenCalled();
});
