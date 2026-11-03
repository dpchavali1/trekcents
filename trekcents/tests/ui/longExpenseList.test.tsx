// A long group mounts only a window of expense rows (review finding 11), while search still reaches every
// expense and the overview sections below the rows still render.
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

const COUNT = 300;
const id = (i: number) => `e${String(i).padStart(4, '0')}`;

async function open() {
  const h = await makeApp();
  for (let i = 1; i <= COUNT; i++) {
    await h.app.repo.addExpense('u1', expenseInput(id(i), 100 + i, { description: `Item ${String(i).padStart(4, '0')}` }), `op${i}`);
  }
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId(`expense-${id(COUNT)}`); // latest first
  return { user };
}

const mountedRows = () => within(screen.getByTestId('group')).queryAllByTestId(/^expense-e\d{4}$/).length;

test('mounts a window of rows, not the whole list', async () => {
  await open();
  expect(mountedRows()).toBeGreaterThan(0);
  expect(mountedRows()).toBeLessThan(60);
  expect(screen.queryByTestId(`expense-${id(1)}`)).not.toBeOnTheScreen(); // the oldest is far below the window
});

test('search reaches an expense outside the window', async () => {
  const { user } = await open();
  await user.type(screen.getByLabelText('Search by name or amount'), 'Item 0001');
  expect(screen.getByTestId(`expense-${id(1)}`)).toBeOnTheScreen();
  expect(screen.getByText(`1 of ${COUNT} expenses`)).toBeOnTheScreen();
});

test('the overview sections after the rows still render', async () => {
  await open();
  expect(screen.getByTestId('section-settle')).toBeOnTheScreen(); // above the rows
  expect(screen.getByTestId('section-people')).toBeOnTheScreen(); // below the rows
  expect(screen.getByText('All expenses')).toBeOnTheScreen();
});
