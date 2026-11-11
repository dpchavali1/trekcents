import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Share } from 'react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

async function open(role: 'owner' | 'editor' | 'viewer' = 'owner') {
  const h = await makeApp({ role });
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1'); // A paid; B owes A 500
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('section-settle')); // "See all payments" starts closed
  return { h, user };
}
const live = async (h: Awaited<ReturnType<typeof makeApp>>) => (await h.app.repo.listExpenses('u1', 'g1')).filter((v) => !v.deleted);

test('Mark as paid asks first, then records a repayment that waits for the receiver; Undo takes it back', async () => {
  // An editor records it; A hasn't joined, so a group owner confirms in A's place (worker policy.ts paymentConsent).
  const { h, user } = await open('editor');
  expect(await screen.findByText('B pays A')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
  expect(screen.getByText('Record this payment?')).toBeOnTheScreen();
  expect(screen.getByText("B paid A ₹5.00. A hasn't joined, so a group owner has to confirm it before balances change. You can undo it right after.")).toBeOnTheScreen();
  expect(await live(h)).toHaveLength(1); // nothing yet
  await user.press(screen.getByRole('button', { name: 'Record payment' }));

  expect(await screen.findByText("Saved on this phone: B paid A ₹5.00. A hasn't joined, so a group owner has to confirm it before it counts.")).toBeOnTheScreen();
  // Not this account's to confirm, so it counts only once an owner confirms it (UX_REFRESH_PLAN phase 0).
  expect(await screen.findByText("B paid A ₹5.00. A hasn't joined, so a group owner confirms it.")).toBeOnTheScreen();
  expect(screen.getByText('B pays A')).toBeOnTheScreen();
  const repaid = (await live(h)).find((v) => v.expense.categoryId === 'settlement')!;
  expect(repaid.expense).toMatchObject({ payerParticipantId: 'b', explicitParticipantIds: ['a'], convertedGroupAmountMinor: 500, splitMode: 'EXPLICIT_EQUAL' });
  expect(screen.getByTestId('dashboard-total')).toHaveTextContent('₹10.00'); // a repayment is not spending

  await user.press(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(async () => expect(await live(h)).toHaveLength(1));
  expect(await screen.findByText('B pays A')).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByTestId('waiting-payments')).not.toBeOnTheScreen());
});

test('an owner recording a payment to someone who has not joined is the confirmation: it counts straight away', async () => {
  const { h, user } = await open();
  await user.press(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
  expect(screen.getByText("B paid A ₹5.00. This updates everyone's balances. You can undo it right after, or delete it later.")).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Record payment' }));
  expect(await screen.findByText('Saved on this phone: B paid A ₹5.00.')).toBeOnTheScreen();
  await waitFor(() => expect(screen.queryByText('B pays A')).not.toBeOnTheScreen());
  expect(screen.queryByTestId('waiting-payments')).not.toBeOnTheScreen();
  expect((await live(h)).filter((v) => v.expense.categoryId === 'settlement')).toHaveLength(1);
});

test('Cancel in the confirmation records nothing', async () => {
  const { h, user } = await open();
  await user.press(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(await live(h)).toHaveLength(1);
});

test('a recorded payment shows in the list as who paid whom and can be deleted after a confirmation', async () => {
  const { h, user } = await open();
  await user.press(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
  await user.press(screen.getByRole('button', { name: 'Record payment' }));
  await screen.findByText('Saved on this phone: B paid A ₹5.00.');
  await user.press(screen.getByRole('button', { name: 'OK' }));

  await screen.findByTestId('expense-e1');
  await user.press(screen.getByRole('button', { name: /^B paid A, ₹5\.00, payment/ }));
  expect(screen.getByTestId('repayment-sheet')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Delete payment' }));
  expect(screen.getByText('Delete this payment?')).toBeOnTheScreen();
  await user.press(screen.getAllByRole('button', { name: 'Delete payment' }).at(-1)!);
  await waitFor(async () => expect(await live(h)).toHaveLength(1));
  expect(await screen.findByText('B pays A')).toBeOnTheScreen();
});

test('viewers cannot record payments', async () => {
  await open('viewer');
  expect(await screen.findByText('B pays A')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /Mark as paid/ })).not.toBeOnTheScreen();
});

import { syncPass } from '../../src/data/sync';
import type { ExpenseDoc } from '../../src/domain/schema';

test('a declined payment deletion offers recovery and Use latest restores the confirmed payment', async () => {
  const h = await makeApp(); const user = userEvent.setup();
  const paid = { ...expenseInput('payment', 500, { categoryId: 'settlement', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'] }),
    revision: 1, createdAt: 0, createdByUid: 'u1', updatedAt: 0, updatedByUid: 'u1', schemaVersion: 2, clientOperationId: 'payment-op' } as ExpenseDoc;
  await h.app.repo.upsertServerExpense(paid);
  await h.app.repo.deleteExpense('u1', 'g1', 'payment', 'delete-payment');
  await syncPass(h.db, { uid: 'u1', now: h.app.deps.now, random: () => 0,
    send: async () => ({ kind: 'failed', requestId: 'payment-request', failure: { kind: 'rejected', code: 'APPROVAL_SENT', message: 'Sent for approval' } }) });
  await h.app.repo.applyRequestResolved('g1', { requestId: 'payment-request', kind: 'EXPENSE_DELETE', expenseId: 'payment', status: 'rejected', resolvedAt: 1 });
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('expense-payment'));
  expect(await screen.findByTestId('repayment-retry')).toBeOnTheScreen();
  await user.press(screen.getByTestId('repayment-latest'));
  await user.press(screen.getByRole('button', { name: 'Discard my change' }));
  await waitFor(async () => expect((await live(h))[0].deleted).toBe(false));
  expect(await h.app.repo.listOperations('u1')).toHaveLength(0);
});

test('Remind opens the share sheet with who owes whom, and records nothing', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const { h, user } = await open('viewer'); // a reminder changes nothing, so viewers can send one too
  await user.press(await screen.findByRole('button', { name: 'Send a reminder to B' }));
  await user.press(await screen.findByTestId('remind-friendly')); // Remind first asks for a tone
  expect(share).toHaveBeenCalledWith({ message: expect.stringMatching(/^Hi B, MoniSplit shows you owe A ₹5\.00 for “.+”\./) });
  expect(await live(h)).toHaveLength(1);
  share.mockRestore();
});
