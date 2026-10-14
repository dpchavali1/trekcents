import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

// An expense another phone saved with a split this version does not know (spec 0.5 #2: fail closed).
async function openWithNewerExpense(patch: string) {
  const h = await makeApp({ role: 'owner' });
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1');
  await h.db.runAsync(`UPDATE expenses SET local_json = json_patch(local_json, ?) WHERE expense_id = 'e1'`, [patch]);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  return user;
}

test('the group asks for an update instead of showing balances it cannot work out', async () => {
  await openWithNewerExpense('{"splitMode":"EXACT"}');
  expect(await screen.findByText("This group has an expense from a newer version of MoniSplit. Update MoniSplit to see this group's balances.")).toBeOnTheScreen();
  expect(screen.queryByText('B pays A')).not.toBeOnTheScreen();
});

test('an expense with newer split fields cannot be edited here, only deleted', async () => {
  const user = await openWithNewerExpense('{"splitShares":[{"participantId":"a","value":1000}]}');
  expect(await screen.findByText(/Update MoniSplit to see this group's balances/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: /^Dinner, ₹10\.00/ })); // the list stays visible
  expect(await screen.findByText(/saved by a newer version of MoniSplit\. Update MoniSplit to see or change how it is split/)).toBeOnTheScreen();
  expect(screen.queryByText(/^Split: /)).not.toBeOnTheScreen(); // would wrongly say everyone
  expect(screen.queryByTestId('expense-edit')).not.toBeOnTheScreen();
  expect(screen.getByTestId('expense-delete')).toBeOnTheScreen();
});
