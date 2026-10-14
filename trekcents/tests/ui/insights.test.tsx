import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

test('Highlights shows the daily and per-person average, repeat places and the biggest expenses', async () => {
  const h = await makeApp({ role: 'owner' });
  await h.app.repo.addExpense('u1', expenseInput('e1', 3000, { description: 'Swiggy', expenseDate: '2026-10-01' }), 'op1');
  await h.app.repo.addExpense('u1', expenseInput('e2', 1000, { description: 'SWIGGY #4411', expenseDate: '2026-10-02' }), 'op2');
  await h.app.repo.addExpense('u1', expenseInput('e3', 8000, { description: 'Hotel', expenseDate: '2026-10-04' }), 'op3');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  await user.press(await screen.findByRole('button', { name: /Highlights/ }));
  expect(screen.getByText('₹30.00 a day over 4 days')).toBeOnTheScreen(); // ₹120 over Oct 1–4
  expect(screen.getByText('₹60.00 per person')).toBeOnTheScreen();
  expect(screen.getByLabelText('Swiggy, 2 times, ₹40.00')).toBeOnTheScreen();
  expect(screen.queryByLabelText(/^Hotel, 1 time/)).not.toBeOnTheScreen(); // one-off places are not "places"
  expect(screen.getByLabelText(/^Hotel, .*₹80\.00$/)).toBeOnTheScreen();
});
