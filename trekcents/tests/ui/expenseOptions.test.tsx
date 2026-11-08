// Expense entry keeps amount, description, payer and split up front; date and category sit behind "More options",
// whose collapsed summary always names their current values. Expense rows mark a bill photo with a vector icon.
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

async function open(setup?: (h: Awaited<ReturnType<typeof makeApp>>) => Promise<void>) {
  const h = await makeApp();
  await setup?.(h);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  return { h, user };
}

test('date and category start collapsed, and the summary shows values changed from the defaults', async () => {
  const { user } = await open();
  await user.press(await screen.findByTestId('open-entry'));
  await screen.findByLabelText('Amount (INR)');
  const toggle = screen.getByTestId('entry-options');
  expect(toggle).not.toBeExpanded();
  expect(screen.queryByTestId('entry-date-prev')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('entry-category')).not.toBeOnTheScreen();
  expect(screen.getByTestId('entry-options-summary')).toHaveTextContent(/^Today · /);

  await user.press(toggle);
  expect(toggle).toBeExpanded();
  await user.press(screen.getByTestId('entry-date-prev'));
  await user.press(screen.getByTestId('entry-category'));
  await user.press(screen.getByTestId('category-sheet-gifts'));
  await user.press(screen.getByTestId('entry-options'));

  expect(screen.getByTestId('entry-options-summary')).toHaveTextContent('Yesterday · Gifts');
  expect(screen.getByRole('button', { name: 'More options: Yesterday · Gifts' })).toBeOnTheScreen();
});

test('an expense with a bill photo shows a camera icon and says so in its label, not an emoji', async () => {
  await open(async (h) => {
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner', receiptId: 'r1' }), 'op1',
      { receiptId: 'r1', localUri: 'file:///doc/receipts/r1.jpg', sha256: 'x', byteSize: 10 });
    await h.app.repo.addExpense('u1', expenseInput('e2', 500, { description: 'Tea' }), 'op2');
  });
  const row = await screen.findByTestId('expense-e1');
  expect(row.props.accessibilityLabel).toMatch(/, has a bill photo/);
  expect(screen.getByTestId('expense-photo-e1', { includeHiddenElements: true })).toBeOnTheScreen();
  expect(screen.queryByTestId('expense-photo-e2', { includeHiddenElements: true })).not.toBeOnTheScreen();
  expect(screen.getByTestId('expense-e2').props.accessibilityLabel).not.toMatch(/bill photo/);
  expect(screen.queryByText(/📷/)).not.toBeOnTheScreen();
});
