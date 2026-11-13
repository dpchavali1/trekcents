// Phase 0 of docs/UX_REFRESH_PLAN.md: a payment someone else has to confirm never shows as settled before they do.
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import type { GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { LOCAL_UID } from '../../src/data/sample';

const person = (id: string, more: Partial<ParticipantDoc>): ParticipantDoc => ({
  participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more,
});

// Offline: nothing reaches the server, so every change stays saved on this phone.
const offline = async (name: string) => {
  if (name === 'v2CreateExpense') return new Promise(() => undefined);
  if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
  return name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : {};
};

// From "Your next payment" (UX_REFRESH_PLAN phase 1): the button is worded for the sender or the receiver.
async function recordSuggestedPayment(user: ReturnType<typeof userEvent.setup>, confirm: string) {
  await user.press(await screen.findByTestId('next-paid-b-a'));
  await user.press(within(screen.getByTestId('confirm-repayment')).getByRole('button', { name: confirm }));
}

test('the sender records a payment offline: balances, suggested payments and Home still show it owed', async () => {
  const h = await makeApp({ role: 'owner', call: offline });
  await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1' })); // I am B, the sender
  // A has joined (another account), so A, not an owner, confirms the payment (worker policy.ts paymentConsent).
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u2', revision: 5 }));
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 500
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByRole('button', { name: 'I paid A ₹5.00' })).toBeOnTheScreen();
  await recordSuggestedPayment(user, 'Record payment');

  expect(await screen.findByText('You paid A ₹5.00. Waiting for A to confirm.')).toBeOnTheScreen();
  expect(screen.getByText('You pay A')).toBeOnTheScreen(); // still owed until A confirms
  expect(screen.queryByTestId('next-paid-b-a')).not.toBeOnTheScreen(); // no second payment for the same debt
  await user.press(screen.getByTestId('section-settle'));
  expect(screen.getByText('B paid A ₹5.00. Waiting for A to confirm.')).toBeOnTheScreen();
  expect(screen.queryByText('B pays A')).not.toBeOnTheScreen(); // mine: in "Your payments" only (ux H1)
  expect(screen.queryByText('Everyone is even. Nobody needs to pay anyone.')).not.toBeOnTheScreen();
  expect(screen.queryByText("You're settled up")).not.toBeOnTheScreen();
  expect(screen.getByText('You owe')).toBeOnTheScreen();
  expect(screen.queryByTestId('mark-paid-b-a')).not.toBeOnTheScreen();
  // The held payment is not one of the changes the totals include.
  expect(screen.getByText('↑ Includes 1 change saved on this phone, waiting to upload.')).toBeOnTheScreen();

  const [card] = await h.app.groups.homeCards('u1');
  expect(card.myBalanceMinor).toBe(-500);
  expect(card.settlement).toEqual({ toPay: 1, toReceive: 0 });

  const dash = await h.app.repo.groupDashboard('u1', 'g1');
  expect(dash.summary.people.get('a')!.balanceMinor).toBe(500);
  expect(dash.waitingPayments).toEqual([expect.objectContaining({ fromId: 'b', toId: 'a', amountMinor: 500, removal: false })]);
  h.db.kill();
});

test('a phone-only group: a recorded payment settles the debt at once, everywhere', async () => {
  const h = await makeApp({ role: 'owner', call: offline });
  const row = await h.db.getFirstAsync<{ server_json: string }>('SELECT server_json FROM groups WHERE group_id = ?', ['g1']);
  const group = JSON.parse(row!.server_json) as GroupDoc;
  await h.app.repo.upsertServerGroup('g1', { ...group, createdByUid: LOCAL_UID, revision: group.revision + 1 }); // never syncs
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 500; nobody has an account
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('section-settle'));
  await user.press(screen.getByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
  expect(screen.getByText("B paid A ₹5.00. This updates everyone's balances. You can undo it right after, or delete it later.")).toBeOnTheScreen();
  await user.press(within(screen.getByTestId('confirm-repayment')).getByRole('button', { name: 'Record payment' }));

  expect(await screen.findByText('Saved on this phone: B paid A ₹5.00.')).toBeOnTheScreen();
  expect(await screen.findByText('Everyone is even. Nobody needs to pay anyone.')).toBeOnTheScreen();
  expect(screen.queryByTestId('waiting-payments')).not.toBeOnTheScreen();
  const dash = await h.app.repo.groupDashboard('u1', 'g1');
  expect(dash.waitingPayments).toEqual([]);
  expect(dash.summary.people.get('a')!.balanceMinor).toBe(0);
  // Home's card uses the same rule: seen as B (the sender), nothing is left to pay.
  await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1', revision: 3 }));
  const [card] = await h.app.groups.homeCards('u1');
  expect(card.myBalanceMinor).toBe(0);
  expect(card.settlement).toEqual({ toPay: 0, toReceive: 0 });
  h.db.kill();
});

test('the receiver records a payment offline: it counts straight away', async () => {
  const h = await makeApp({ role: 'owner', call: offline });
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' })); // I am A, the receiver
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByText('B pays you')).toBeOnTheScreen();
  await recordSuggestedPayment(user, 'Confirm received');

  await waitFor(() => expect(screen.queryByTestId('next-payment')).not.toBeOnTheScreen());
  await user.press(screen.getByTestId('section-settle'));
  expect(await screen.findByText('Everyone is even. Nobody needs to pay anyone.')).toBeOnTheScreen();
  expect(screen.queryByTestId('waiting-payments')).not.toBeOnTheScreen();
  expect((await h.app.repo.groupDashboard('u1', 'g1')).waitingPayments).toEqual([]);
  h.db.kill();
});
