import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

async function open() {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Beach lunch', categoryId: 'food', payerParticipantId: 'a' }), 'op1');
  await h.app.repo.addExpense('u1', expenseInput('e2', 2500, { description: 'Airport taxi', categoryId: 'travel', payerParticipantId: 'b' }), 'op2');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('expense-e1');
  return { h, user };
}
const lunch = () => screen.queryByTestId('expense-e1');
const taxi = () => screen.queryByTestId('expense-e2');

test('searching narrows the list, says how many match, and clearing brings everything back', async () => {
  const { user } = await open();
  expect(lunch()).toBeOnTheScreen();
  expect(taxi()).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Search by name or amount'), 'TAXI');
  expect(lunch()).not.toBeOnTheScreen();
  expect(taxi()).toBeOnTheScreen();
  expect(screen.getByText('1 of 2 expenses')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Clear filters' }));
  expect(lunch()).toBeOnTheScreen();
  expect(screen.getByLabelText('Search by name or amount')).toHaveDisplayValue('');
});

test('category and payer chips filter together; a miss says so', async () => {
  const { user } = await open();
  await user.press(screen.getByRole('button', { name: 'Filters' }));
  await user.press(screen.getByRole('button', { name: 'Travel' }));
  expect(lunch()).not.toBeOnTheScreen();
  expect(taxi()).toBeOnTheScreen();
  await user.press(screen.getByTestId('expense-filter-payer-a')); // paid by A: the taxi was B's
  expect(screen.getByText('No expenses match these filters.')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Clear filters' }));
  expect(lunch()).toBeOnTheScreen();
});

test('only categories and payers that appear are offered', async () => {
  const { user } = await open();
  await user.press(screen.getByRole('button', { name: 'Filters' }));
  expect(screen.getByRole('button', { name: 'Food & drinks' })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Medical' })).not.toBeOnTheScreen();
});

test('typing an amount finds the expense; "With receipt" hides rows without one', async () => {
  const { user } = await open();
  await user.type(screen.getByLabelText('Search by name or amount'), '25');
  expect(lunch()).not.toBeOnTheScreen();
  expect(taxi()).toBeOnTheScreen();
  await user.clear(screen.getByLabelText('Search by name or amount'));
  await user.press(screen.getByRole('button', { name: 'Filters' }));
  await user.press(screen.getByTestId('expense-filter-flag-unsynced')); // neither has uploaded yet
  expect(lunch()).toBeOnTheScreen();
  await user.press(screen.getByTestId('expense-filter-flag-receipt'));
  expect(screen.getByText('No expenses match these filters.')).toBeOnTheScreen();
});

test('a long history mounts one page of rows; "Show more" adds older ones and search still reaches all of them', async () => {
  const h = await makeApp();
  for (let i = 1; i <= 60; i++) await h.app.repo.addExpense('u1', expenseInput(`x${i}`, 100 * i, { description: `Item ${i}`, payerParticipantId: 'a' }), `op${i}`);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('expense-x60'); // latest first
  expect(screen.getAllByTestId(/^expense-x\d+$/)).toHaveLength(50);
  expect(screen.queryByTestId('expense-x1')).not.toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Show more (10 older)' }));
  expect(screen.getAllByTestId(/^expense-x\d+$/)).toHaveLength(60);
  expect(screen.queryByTestId('expense-list-more')).not.toBeOnTheScreen();
  await user.type(screen.getByLabelText('Search by name or amount'), 'Item 1'); // a new filter starts from one page again
  expect(screen.getByTestId('expense-x1')).toBeOnTheScreen();
  expect(screen.getByTestId('expense-x10')).toBeOnTheScreen();
});
