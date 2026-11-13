// Phase 1 of docs/UX_REFRESH_PLAN.md: your next payment first, the full list behind "See all payments", quieter
// shortcuts, the report in the More sheet, and payment actions worded for who is pressing them.
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import type { ParticipantDoc } from '../../src/domain/schema';
import { paymentConfirmations } from '../../src/features/groups/membershipModel';
import { myTransfers, paymentRole, waitingPaymentFor } from '../../src/features/dashboard/dashboardModel';
import type { RequestList, RequestView } from '../../src/data/membershipActions';

const person = (id: string, more: Partial<ParticipantDoc> = {}): ParticipantDoc => ({
  participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more,
});

// B says they paid me (A) ₹5: the server filed it for my confirmation.
const paymentRequest = (over: Partial<RequestView> = {}): RequestView => ({
  requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_CREATE', subjectId: 'pay1', requestedBy: 'u2', status: 'pending',
  createdAt: 0, expiresAt: 1e15, resolvedAt: null,
  payload: { review: { payment: { senderName: 'B', receiverName: 'A', expenseDate: '2026-10-02', amountMinor: 500, currencyCode: 'INR' } } },
  votes: [{ uid: 'u2', vote: 'approve' }, { uid: 'u1', vote: null }], ...over,
});

// `outcome`: the status the server reports after an approval (the worker returns the request view after finalizing).
function server(requests: RequestView[] = [], calls: { name: string; data: any }[] = [], outcome: RequestView['status'] = 'approved') {
  return async (name: string, data: unknown) => {
    calls.push({ name, data });
    if (name === 'v2CreateExpense') return new Promise(() => undefined); // stays saved on this phone
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
    if (name === 'v2RespondToRequest') {
      const [r] = requests.splice(0);
      return { ...r, status: (data as { approve: boolean }).approve ? outcome : 'rejected' };
    }
    return name === 'v2ListRequests' ? { approvalRequired: false, requests: [...requests] } : {};
  };
}

describe('model', () => {
  const x = { fromId: 'b', toId: 'a', from: 'B', to: 'A', amountMinor: 500 };
  test('paymentRole: sender, receiver, ask a linked receiver, plain mark otherwise', () => {
    expect(paymentRole(x, 'b', true)).toBe('sender');
    expect(paymentRole(x, 'a', false)).toBe('receiver');
    expect(paymentRole(x, 'c', true)).toBe('ask');
    expect(paymentRole(x, 'c', false)).toBe('mark');
    expect(paymentRole(x, null, false)).toBe('mark');
  });
  test('myTransfers: only mine, largest first; nobody claimed means none', () => {
    const rows = [x, { ...x, fromId: 'c', from: 'C', amountMinor: 900 }, { ...x, fromId: 'd', toId: 'e', amountMinor: 5000 }];
    expect(myTransfers(rows, 'a').map((r) => r.amountMinor)).toEqual([900, 500]);
    expect(myTransfers(rows, null)).toEqual([]);
  });
  test('waitingPaymentFor ignores removals and other pairs', () => {
    const w = { ...x, expenseId: 'p', removal: false };
    expect(waitingPaymentFor([w], x)).toBe(w);
    expect(waitingPaymentFor([{ ...w, removal: true }], x)).toBeNull();
    expect(waitingPaymentFor([{ ...w, toId: 'c' }], x)).toBeNull();
  });
  test('paymentConfirmations: only payment requests waiting on my vote', () => {
    const list: RequestList = { approvalRequired: false, requests: [
      paymentRequest(),
      paymentRequest({ requestId: 'voted', votes: [{ uid: 'u1', vote: 'approve' }] }),
      paymentRequest({ requestId: 'plain', payload: { summary: { description: 'Cab', amountMinor: 1, expenseDate: '2026-10-02' } } }),
      paymentRequest({ requestId: 'closed', status: 'approved' }),
    ] };
    expect(paymentConfirmations(list, 'u1')).toEqual([{ requestId: 'r1', from: 'B', amountMinor: 500, currencyCode: 'INR' }]);
    expect(paymentConfirmations(null, 'u1')).toEqual([]);
  });
});

test('first screen: balance, your next payment, quiet shortcuts; all payments closed; report only in More', async () => {
  const h = await makeApp({ role: 'owner', call: server() });
  await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1' })); // I am B
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 500
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  const card = await screen.findByTestId('next-payment');
  expect(within(card).getByText('Your payments')).toBeOnTheScreen();
  expect(within(card).getByText('You pay A')).toBeOnTheScreen();
  expect(within(card).getByRole('button', { name: 'I paid A ₹5.00' })).toBeOnTheScreen();
  expect(within(card).queryByRole('button', { name: /Remind/ })).not.toBeOnTheScreen(); // never remind yourself

  expect(screen.getByTestId('section-settle')).toBeCollapsed();
  expect(screen.getByRole('button', { name: 'See all payments, None between others' })).toBeOnTheScreen();
  expect(screen.queryByText('B pays A')).not.toBeOnTheScreen();
  expect(screen.getByText('All expenses')).toBeOnTheScreen();
  expect(within(screen.getByTestId('group-shortcuts')).getByRole('button', { name: 'People (2)' })).toBeOnTheScreen();

  expect(screen.queryByTestId('open-report')).not.toBeOnTheScreen();
  await user.press(screen.getByTestId('group-more'));
  await user.press(within(screen.getByTestId('group-more-sheet')).getByTestId('open-report'));
  expect(await screen.findByTestId('report')).toBeOnTheScreen();
  h.db.kill();
});

test('nothing to do for me: no next-payment card', async () => {
  const h = await makeApp({ role: 'owner', call: server() });
  await h.app.repo.upsertServerParticipant('g1', person('c', { claimedByUid: 'u1' })); // I am C, not in the payment
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] }), 'op1');
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByText('All expenses')).toBeOnTheScreen();
  expect(screen.queryByTestId('next-payment')).not.toBeOnTheScreen();
  h.db.kill();
});

test('another editor asks the receiver to confirm, and the copy says balances change only then', async () => {
  const h = await makeApp({ role: 'owner', call: server() });
  await h.app.repo.upsertServerParticipant('g1', person('c', { claimedByUid: 'u1' })); // I am C
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u2' })); // A has an account to ask
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] }), 'op1');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('section-settle'));
  await user.press(screen.getByRole('button', { name: 'Ask A to confirm that B paid ₹5.00' }));

  const sheet = within(screen.getByTestId('confirm-repayment'));
  expect(sheet.getByText('Ask A to confirm?')).toBeOnTheScreen();
  expect(sheet.getByText('This sends A a request to confirm that B paid them ₹5.00. Balances change once A confirms. You can undo it right after.')).toBeOnTheScreen();
  await user.press(sheet.getByRole('button', { name: 'Send request' }));

  expect(await screen.findByText('Saved on this phone: B paid A ₹5.00. A has to confirm it before it counts.')).toBeOnTheScreen();
  expect(await screen.findByText('B paid A ₹5.00. Waiting for A to confirm.')).toBeOnTheScreen();
  expect(screen.getByText('B pays A')).toBeOnTheScreen();
  expect(screen.queryByTestId('mark-paid-b-a')).not.toBeOnTheScreen();
  h.db.kill();
});

test('the receiver confirms a payment someone says they made, from the Group screen', async () => {
  const calls: { name: string; data: any }[] = [];
  const h = await makeApp({ role: 'owner', call: server([paymentRequest()], calls) });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' })); // I am A
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  const row = await screen.findByTestId('confirm-payment-r1');
  expect(within(row).getByText('B says they paid you ₹5.00')).toBeOnTheScreen();
  await user.press(within(row).getByRole('button', { name: 'Confirm you received ₹5.00 from B' }));

  expect(await screen.findByText('Confirmed: B paid you ₹5.00. Balances update once it syncs.')).toBeOnTheScreen();
  expect(calls.find((c) => c.name === 'v2RespondToRequest')!.data).toMatchObject({ requestId: 'r1', approve: true });
  await waitFor(() => expect(screen.queryByTestId('confirm-payment-r1')).not.toBeOnTheScreen());
  h.db.kill();
});

test.each([
  ['stale', "B's payment of ₹5.00 wasn't recorded: the group changed since it was sent, or the request had closed. Balances are unchanged; ask them to record it again."],
  ['pending', "Your answer is saved. B's payment of ₹5.00 counts once everyone needed has answered."],
] as const)('an approval the server leaves %s never says Confirmed', async (outcome, message) => {
  const h = await makeApp({ role: 'owner', call: server([paymentRequest()], [], outcome) });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' }));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  const row = await screen.findByTestId('confirm-payment-r1');
  await user.press(within(row).getByRole('button', { name: 'Confirm you received ₹5.00 from B' }));
  expect(await screen.findByText(message)).toBeOnTheScreen();
  expect(screen.queryByText(/^Confirmed:/)).not.toBeOnTheScreen();
  h.db.kill();
});

test('Not received asks once more, then rejects the request (review 11-12 #3)', async () => {
  const calls: { name: string; data: any }[] = [];
  const h = await makeApp({ role: 'owner', call: server([paymentRequest()], calls) });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' }));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('not-received-r1'));
  expect(await screen.findByText("Tell B you did not receive ₹5.00? Their payment won't count, and they are told.")).toBeOnTheScreen();
  expect(calls.some((c) => c.name === 'v2RespondToRequest')).toBe(false);
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(await screen.findByText('B says they paid you ₹5.00')).toBeOnTheScreen();
  await user.press(await screen.findByTestId('not-received-r1'));
  await user.press(await screen.findByTestId('not-received-confirm-r1'));
  expect(await screen.findByText("Marked as not received. B's payment of ₹5.00 won't count.")).toBeOnTheScreen();
  expect(calls.find((c) => c.name === 'v2RespondToRequest')!.data).toMatchObject({ requestId: 'r1', approve: false });
  h.db.kill();
});

test('a failed answer keeps the request and says it failed', async () => {
  const h = await makeApp({ role: 'owner', call: async (name) => {
    if (name === 'v2RespondToRequest') throw Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'REQUEST_CLOSED' } });
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
    return name === 'v2ListRequests' ? { approvalRequired: false, requests: [paymentRequest()] } : {};
  } });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' }));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('confirm-received-r1'));
  expect(await screen.findByText(/^Couldn't answer B's payment: /)).toBeOnTheScreen();
  expect(screen.queryByText(/^Confirmed:/)).not.toBeOnTheScreen();
  h.db.kill();
});

test('viewers see no payment confirmations to answer', async () => {
  const h = await makeApp({ role: 'viewer', call: server([paymentRequest()]) });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' }));
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByText('All expenses')).toBeOnTheScreen();
  expect(screen.queryByTestId('confirm-payment-r1')).not.toBeOnTheScreen();
  h.db.kill();
});
