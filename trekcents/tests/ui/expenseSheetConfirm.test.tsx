import { makeApp } from './testApp';
import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { setLanguage } from '../../src/i18n';
import { expenseInput } from '../data/harness';

afterEach(async () => { await act(async () => { await setLanguage('en'); }); });

test('the delete confirmation is translated once, not shown as a missing translation', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 10000, { description: 'Cab' }), 'e1-create');
  await act(async () => { await setLanguage('hi'); });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('expense-e1'));
  await user.press(screen.getByTestId('expense-delete'));
  await user.press(await screen.findByRole('button', { name: 'खर्च मिटाएँ' }));
  expect(await screen.findByText('“Cab” हटाया गया। अपलोड होने पर बाकी लोग इसे हटाया हुआ देखेंगे।')).toBeTruthy();
});

test('a saved edit still confirms when remembering the rate for next time fails', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 83000, {
    originalCurrencyCode: 'USD', originalAmountMinor: 1000, rateToGroupCurrency: '83', rateSource: 'MANUAL',
  }), 'e1-create');
  jest.spyOn(h.app.groups, 'setLastRate').mockRejectedValue(new Error('disk full'));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('expense-e1'));
  await user.press(screen.getByTestId('expense-edit'));
  await user.clear(screen.getByTestId('edit-rate'));
  await user.type(screen.getByTestId('edit-rate'), '84');
  await user.press(screen.getByTestId('edit-save'));
  expect(await screen.findByText('Changes to “Dinner” saved. Others see them once they upload.')).toBeTruthy();
  expect(screen.queryByText(/nothing changed/)).toBeNull();
  await waitFor(async () => expect((await h.app.repo.listExpenses('u1', 'g1'))[0].expense).toMatchObject({ rateToGroupCurrency: '84', convertedGroupAmountMinor: 84000 }));
});

test("an edit opened before someone else's change asks before overwriting it", async () => {
  const h = await makeApp();
  const doc = (revision: number, amount: number, by: string) =>
    ({ ...expenseInput('e1', amount, { originalAmountMinor: amount }), revision, updatedByUid: by, updatedAt: 0, createdAt: 0, createdByUid: 'u2' }) as never;
  await h.app.repo.upsertServerExpense(doc(1, 10000, 'u2'));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('expense-e1'));
  await user.press(screen.getByTestId('expense-edit'));
  // Their new amount reaches this phone while the draft is open.
  await act(async () => { await h.app.repo.upsertServerExpense(doc(2, 20000, 'u2')); });
  await user.clear(screen.getByTestId('edit-description'));
  await user.type(screen.getByTestId('edit-description'), 'Lunch');
  await user.press(screen.getByTestId('edit-save'));

  expect(await screen.findByText('Someone else changed this expense while you were editing. Your changes are not saved yet.')).toBeTruthy();
  expect((await h.app.repo.listOperations('u1')).filter((o) => o.op_type === 'update')).toEqual([]);

  await user.press(screen.getByTestId('edit-changed-mine'));
  await waitFor(async () => expect((await h.app.repo.listOperations('u1')).filter((o) => o.op_type === 'update').map((o) => o.expected_revision)).toEqual([2]));
});
