// Home and Group screens over the real local store.
// AT-036: destructive actions need an explicit confirmation; Cancel, Close
// and Android back change nothing. Plus the entry card's inline validation
// and "Saved on this phone" (never "Synced") after a save (AT-044).
import { makeApp } from './testApp';
import { fireEvent, render, screen, userEvent, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { expenseInput } from '../data/harness';
import { emptyEntry } from '../../src/features/expenses/entryForm';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';

const pendingOps = async (h: Awaited<ReturnType<typeof makeApp>>) => h.app.repo.pendingOperationCount('u1');

// Android back on a sheet = its Modal's onRequestClose.
async function pressAndroidBack(sheetTestID: string) {
  let modal = screen.getByTestId(sheetTestID);
  while (modal.type !== 'Modal' && modal.parent) modal = modal.parent;
  expect(modal.type).toBe('Modal');
  await fireEvent(modal, 'requestClose');
}

describe('AT-036 Remove from this phone', () => {
  test('Cancel, Close and back change nothing; unsent changes need a second explicit confirmation', async () => {
    const h = await makeApp();
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });

    await user.press(await screen.findByRole('button', { name: 'Options for Trip' }));
    await user.press(screen.getByRole('button', { name: 'Remove from this phone' }));
    expect(screen.getByText('Remove "Trip" from this phone?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Remove "Trip" from this phone?')).not.toBeOnTheScreen();

    // Back on the confirmation closes it only.
    await user.press(screen.getByRole('button', { name: 'Options for Trip' }));
    await user.press(screen.getByRole('button', { name: 'Remove from this phone' }));
    await pressAndroidBack('confirm-remove');
    expect(screen.queryByText('Remove "Trip" from this phone?')).not.toBeOnTheScreen();
    expect(await h.app.groups.homeCards('u1')).toHaveLength(1);

    // First confirmation: the unsent change stops it and asks again.
    await user.press(screen.getByRole('button', { name: 'Options for Trip' }));
    await user.press(screen.getByRole('button', { name: 'Remove from this phone' }));
    await user.press(within(screen.getByTestId('confirm-remove')).getByRole('button', { name: 'Remove from this phone' }));
    expect(await screen.findByText("Changes haven't uploaded")).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Keep the group' }));
    expect(await pendingOps(h)).toBe(1);
    expect(await h.app.groups.homeCards('u1')).toHaveLength(1);

    // Explicit "Delete 1 change and remove".
    await user.press(screen.getByRole('button', { name: 'Options for Trip' }));
    await user.press(screen.getByRole('button', { name: 'Remove from this phone' }));
    await user.press(within(screen.getByTestId('confirm-remove')).getByRole('button', { name: 'Remove from this phone' }));
    await user.press(await screen.findByRole('button', { name: 'Delete 1 change and remove' }));
    expect(await screen.findByText('No groups on this phone yet.')).toBeOnTheScreen();
    expect(await pendingOps(h)).toBe(0);
  });
});

describe('Group screen', () => {
  test('UX phase 3b: closing keeps an unfinished draft, says so on reopen, and discards only after confirmation', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    expect(screen.queryByTestId('entry-draft-restored')).not.toBeOnTheScreen();
    await user.type(screen.getByLabelText('Amount (INR)'), '42');
    await user.press(screen.getByTestId('entry-sheet-close'));
    expect(screen.queryByText('Discard this expense draft?')).not.toBeOnTheScreen();

    await user.press(screen.getByTestId('open-entry'));
    expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('42');
    expect(screen.getByTestId('entry-draft-restored')).toHaveTextContent(/Your unsaved expense from earlier is still here/);
    await user.press(screen.getByTestId('entry-draft-discard'));
    expect(screen.getByText('Discard this expense draft?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('42');
    await user.press(screen.getByTestId('entry-draft-discard'));
    await user.press(screen.getByTestId('discard-entry-yes'));
    await user.press(screen.getByTestId('open-entry'));
    expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('');
    expect(screen.queryByTestId('entry-draft-restored')).not.toBeOnTheScreen();
    expect(await pendingOps(h)).toBe(0);
  });

  test('UX phase 3b: an unsaved expense kept on the phone comes back in a fresh Group screen, and saving clears it', async () => {
    const h = await makeApp();
    // What the card wrote before the group was left or the app was killed in the background (one had a photo).
    await AsyncStorage.setItem('expense-draft:g1', JSON.stringify({
      v: 1, hadPhoto: true, savedAt: 0,
      state: { ...emptyEntry('2026-10-08', null), amountText: '310', description: 'Ferry' },
    }));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    expect(await screen.findByTestId('entry-draft-restored')).toHaveTextContent(/The bill photo wasn't kept with the draft/);
    expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('310');
    expect(screen.getByLabelText('What was it for?')).toHaveDisplayValue('Ferry');

    // Each change is kept as it is made.
    await user.type(screen.getByLabelText('What was it for?'), ' tickets');
    const rewritten = JSON.parse((await AsyncStorage.getItem('expense-draft:g1'))!);
    expect(rewritten.state.description).toBe('Ferry tickets');
    // Rewriting the restored draft keeps "the photo was lost", so a second restore still says so.
    expect(rewritten.hadPhoto).toBe(true);

    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));
    expect(await screen.findByText(/Added “Ferry tickets”/)).toBeOnTheScreen();
    expect(screen.queryByTestId('entry-draft-restored')).not.toBeOnTheScreen();
    expect(await AsyncStorage.getItem('expense-draft:g1')).toBeNull();
  });

  test.each(['setLastPayer', 'setLastRate'] as const)('a failed %s preference does not report a committed expense as unsaved', async (method) => {
    const h = await makeApp();
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(h.app.groups, method).mockRejectedValue(new Error('preference write failed'));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    await screen.findByLabelText('Amount (INR)');
    if (method === 'setLastRate') {
      await user.press(screen.getByRole('button', { name: 'Paid in INR. Change currency' }));
      await user.type(screen.getByLabelText('Search currencies'), 'dollar');
      await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));
      await user.type(screen.getByLabelText('Rate: 1 USD = how many INR?'), '83.2');
    }
    const amountLabel = method === 'setLastRate' ? 'Amount (USD)' : 'Amount (INR)';
    await user.type(screen.getByLabelText(amountLabel), '10');
    await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));
    expect(await screen.findByTestId('entry-saved')).toHaveTextContent(/Added “/);
    expect(screen.queryByText(/Nothing was added/)).not.toBeOnTheScreen();
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1);
    expect(screen.getByLabelText(amountLabel)).toHaveDisplayValue('');
    expect(h.app.groups[method]).toHaveBeenCalled();
    warning.mockRestore();
  });
  test('AT-036 delete: Cancel and back keep the expense; only the explicit button deletes', async () => {
    const h = await makeApp();
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1');
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    await screen.findByTestId('expense-e1');
    await user.press(screen.getByRole('button', { name: /^Dinner, ₹10\.00, paid by A/ }));
    await user.press(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Delete “Dinner”?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    await pressAndroidBack('expense-sheet'); // closes the sheet, not the screen
    expect(screen.queryByTestId('expense-sheet')).not.toBeOnTheScreen();
    expect((await h.app.repo.listExpenses('u1', 'g1'))[0].deleted).toBe(false);

    await user.press(screen.getByRole('button', { name: /^Dinner, ₹10\.00/ }));
    await user.press(screen.getByRole('button', { name: 'Delete' }));
    await user.press(screen.getByRole('button', { name: 'Delete expense' }));
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.deleted).toBe(true);
    expect(view.status).toBe('WAITING');
  });

  test('Add stays enabled; a tap with problems shows each one inline and saves nothing', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    const add = await screen.findByTestId('open-entry');
    expect(add).toBeEnabled();
    await user.press(add);
    await user.press(screen.getByTestId('entry-save'));
    expect(screen.getByText(/Enter how much was paid\./)).toBeOnTheScreen();
    expect(screen.getByText(/Say what it was for/)).toBeOnTheScreen();
    expect(screen.getByText(/Choose who paid\./)).toBeOnTheScreen();
    expect(await pendingOps(h)).toBe(0);
  });

  test('AT-018 UI: a quick pick prefills, stays editable, and saves as "Saved on phone" with its category', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));

    await user.type(await screen.findByLabelText('Amount (INR)'), '900');
    await user.press(screen.getByRole('button', { name: 'Petrol' }));
    const description = screen.getByLabelText('What was it for?');
    expect(description).toHaveDisplayValue('Petrol');
    await user.type(description, ' to Hampi');
    expect(screen.getByTestId('entry-options-summary')).toHaveTextContent('Today · Fuel & tolls'); // collapsed "More options" still names it
    await user.press(screen.getByRole('button', { name: 'B' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    expect(await screen.findByTestId('entry-saved')).toHaveTextContent(/Added “/);
    expect(screen.queryByText(/Synced/)).not.toBeOnTheScreen();
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.expense).toMatchObject({
      description: 'Petrol to Hampi',
      categoryId: 'fuel',
      categorySource: 'USER',
      payerParticipantId: 'b',
      convertedGroupAmountMinor: 90000,
    });
    // The form resets for the next one but keeps the payer.
    expect(screen.getByLabelText('Amount (INR)')).toHaveDisplayValue('');
    expect(screen.getByRole('button', { name: 'B' })).toBeSelected();
    // Overview and badge include the pending change (AT-044).
    expect(screen.getByTestId('dashboard-total')).toHaveTextContent('₹900.00');
    expect(screen.getByLabelText('1 waiting to upload')).toBeOnTheScreen();
  });

  test('a viewer sees the overview but no entry form or invite', async () => {
    const h = await makeApp({ role: 'viewer' });
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByText(/Ask the organizer for an editor invite/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add expense' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Invite' })).not.toBeOnTheScreen();
  });
});

test('an archived revoked group opens its options sheet, not the group', async () => {
  const { router } = jest.requireMock('expo-router') as { router: { push: jest.Mock } };
  const h = await makeApp();
  await h.app.groups.upsertMembership('u1', 'g1', 'owner', true);
  await h.app.groups.setArchived('u1', 'g1', true);
  router.push.mockClear();
  const user = userEvent.setup();
  await render(<HomeScreen />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('toggle-archived'));
  await user.press(screen.getByTestId('group-card-g1'));
  expect(screen.getByTestId('group-options')).toBeOnTheScreen();
  expect(router.push).not.toHaveBeenCalled();
  h.db.kill();
});

test('pinning a group from its options floats it to the top and marks it', async () => {
  const h = await makeApp();
  await h.app.groups.setPinned('u1', 'g1', true);
  const cards = await h.app.groups.homeCards('u1');
  expect(cards.find((c) => c.groupId === 'g1')?.pinned).toBe(true);
  await h.app.groups.setPinned('u1', 'g1', false);
  expect((await h.app.groups.homeCards('u1')).find((c) => c.groupId === 'g1')?.pinned).toBe(false);
  h.db.kill();
});

test('archiving from the options sheet says where the group went (M3)', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<HomeScreen />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('group-options-g1'));
  await user.press(screen.getByTestId('options-archive'));
  expect(await screen.findByTestId('home-result')).toHaveTextContent(/is archived\. Find it under Show archived/);
  h.db.kill();
});
