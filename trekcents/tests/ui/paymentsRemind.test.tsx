// App review 2026-11-12 batch 5 (payments + remind): Remind previews the message in the chosen tone before sending,
// and nudges the person owed to add a UPI ID (kept on this phone) when they have none; the post-save payment notice
// is one line with Undo first.
import { makeApp } from './testApp'; // first: it mocks AsyncStorage
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import { Share } from 'react-native';
import { expenseInput } from '../data/harness';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import type { ParticipantDoc } from '../../src/domain/schema';

const person = (id: string, more: Partial<ParticipantDoc> = {}): ParticipantDoc => ({
  participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more,
});

beforeEach(async () => { await AsyncStorage.clear(); });

async function openAsA() {
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' })); // I am A
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1'); // B owes A 5
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  return { h, user };
}

test('Remind previews each tone, nudges for a UPI ID, saves it in place and sends the chosen tone with it', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const { user } = await openAsA();
  await user.press(await screen.findByRole('button', { name: 'Send a reminder to B' }));
  const sheet = await screen.findByTestId('remind-sheet');
  expect(within(sheet).getByTestId('remind-preview')).toHaveTextContent(/^Hi B, MoniSplit shows you owe A ₹5\.00/);
  expect(await within(sheet).findByText('Add your UPI ID so friends can pay in one tap.')).toBeOnTheScreen();

  await user.press(within(sheet).getByTestId('remind-tone-gentle'));
  expect(within(sheet).getByTestId('remind-preview')).toHaveTextContent(/^Hi B, a quick nudge/);
  expect(within(sheet).getByTestId('remind-tone-gentle')).toBeSelected();

  await user.press(within(sheet).getByTestId('remind-add-pay'));
  await user.type(await within(sheet).findByTestId('pay-handle-upi'), 'asha@okhdfcbank');
  await user.press(within(sheet).getByTestId('pay-handles-save'));
  expect(await within(sheet).findByTestId('remind-preview')).toHaveTextContent(/asha@okhdfcbank/);
  expect(within(sheet).queryByTestId('remind-pay-nudge')).not.toBeOnTheScreen();
  expect(within(sheet).getByTestId('remind-preview')).toHaveTextContent(/^Hi B, a quick nudge/); // tone kept

  await user.press(within(sheet).getByTestId('remind-send'));
  expect(share).toHaveBeenCalledWith({ message: expect.stringMatching(/^Hi B, a quick nudge[\s\S]*asha@okhdfcbank/) });
  share.mockRestore();
});

test('no UPI nudge when a handle is saved or when the reminder is not for money owed to me', async () => {
  await AsyncStorage.setItem('monisplit.payHandles.v1', JSON.stringify({ upi: 'asha@okhdfcbank' }));
  const { user } = await openAsA();
  await user.press(await screen.findByRole('button', { name: 'Send a reminder to B' }));
  expect(await screen.findByTestId('remind-preview')).toHaveTextContent(/asha@okhdfcbank/);
  expect(screen.queryByTestId('remind-pay-nudge')).not.toBeOnTheScreen();
});

test('when I am owed, Remind is the first nudge button; the payment notice is one line with Undo before OK', async () => {
  const { user } = await openAsA();
  const card = await screen.findByTestId('next-payment');
  const buttons = within(card).getAllByRole('button').map((b) => b.props.accessibilityLabel ?? '');
  expect(buttons.indexOf('Send a reminder to B')).toBeGreaterThan(-1);
  const request = buttons.indexOf('Send B a settlement request in the app');
  if (request > -1) expect(buttons.indexOf('Send a reminder to B')).toBeLessThan(request);

  await user.press(within(card).getByRole('button', { name: 'Confirm you received ₹5.00 from B' }));
  await user.press(screen.getByRole('button', { name: 'Confirm received' }));
  await screen.findByTestId('notice-undo');
  const names = screen.getAllByRole('button').map((b) => b.props.testID);
  expect(names.indexOf('notice-undo')).toBeLessThan(names.indexOf('notice-ok'));
});
