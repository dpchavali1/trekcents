// App review 2026-11-12 batch 3 (group balances): the balance hero like Home's summary, every payment of mine in
// "Your payments" with others' under "Between others", per person above the expenses, expense rows that say what
// they mean for me, and Home's Hide amounts on this screen too.
import { makeApp } from './testApp'; // first: it mocks AsyncStorage
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { myPart } from '../../src/features/expenses/ExpenseList';
import { readHideAmounts } from '../../src/features/groups/hideAmounts';
import type { ParticipantDoc } from '../../src/domain/schema';

const person = (id: string, more: Partial<ParticipantDoc> = {}): ParticipantDoc => ({
  participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more,
});

beforeEach(async () => { await AsyncStorage.clear(); });

describe('myPart', () => {
  const people = ['a', 'b', 'c'].map((id) => person(id));
  const e = (more = {}) => ({ ...expenseInput('e1', 900, { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'], ...more }), deletedAt: null }) as never;
  test('lent, owe, not involved; nothing for payments, deleted rows or nobody claimed', () => {
    expect(myPart(e(), people, '2026-10-01', 'a')).toEqual({ kind: 'lent', minor: 450 });
    expect(myPart(e(), people, '2026-10-01', 'b')).toEqual({ kind: 'owe', minor: 450 });
    expect(myPart(e(), people, '2026-10-01', 'c')).toEqual({ kind: 'none' });
    expect(myPart(e(), people, '2026-10-01', null)).toBeNull();
    expect(myPart(e(), people, '2026-10-01', 'a', true)).toBeNull();
    expect(myPart(e({ categoryId: 'settlement', explicitParticipantIds: ['b'] }), people, '2026-10-01', 'a')).toBeNull();
  });
});

test('hero, every payment of mine with Show all, per person above the expenses, rows say what I owe or lent', async () => {
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' })); // I am A
  for (const id of ['c', 'd', 'e']) await h.app.repo.upsertServerParticipant('g1', person(id));
  await h.app.repo.addExpense('u1', expenseInput('e1', 5000), 'op1'); // A paid 50 for five: B, C, D, E each owe A 10
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  const hero = await screen.findByTestId('group-balance');
  expect(within(hero).getByText('You get back')).toBeOnTheScreen();
  expect(within(hero).getByTestId('group-balance-amount')).toHaveTextContent('₹40.00');

  const card = screen.getByTestId('next-payment');
  expect(within(card).getByText('Your payments')).toBeOnTheScreen();
  expect(within(card).getAllByText(/ pays you$/)).toHaveLength(3);
  await user.press(within(card).getByRole('button', { name: 'Show all (4)' }));
  expect(within(card).getAllByText(/ pays you$/)).toHaveLength(4);
  expect(screen.getByRole('button', { name: 'See all payments, None between others' })).toBeOnTheScreen();

  // By person sits above "All expenses", collapsed, with the two people furthest from even as its summary.
  const people = screen.getByTestId('section-people');
  expect(screen.getByRole('button', { name: 'Paid / Share / Balance, A +₹40.00 · B −₹10.00' })).toBeOnTheScreen();
  await user.press(people);
  expect(screen.getByTestId('person-a')).toHaveProp('accessibilityLabel', 'A, Gets back ₹40.00, Paid ₹50.00 · Share ₹10.00');
  expect(screen.getAllByText('Owes ₹10.00')).toHaveLength(4);

  expect(screen.getByTestId('expense-mine-e1')).toHaveTextContent('You lent ₹40.00');
  expect(screen.getByRole('button', { name: /^Dinner, ₹50\.00, paid by A, .*, You lent ₹40\.00$/ })).toBeOnTheScreen();
  h.db.kill();
});

test('payments between other people are listed under "Between others"; mine are not repeated there', async () => {
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', person('c', { claimedByUid: 'u1' })); // I am C
  await h.app.repo.upsertServerParticipant('g1', person('d'));
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] }), 'op1'); // B owes A 5
  await h.app.repo.addExpense('u1', expenseInput('e2', 600, { payerParticipantId: 'c', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['c', 'd'] }), 'op2'); // D owes me 3
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  expect(within(await screen.findByTestId('next-payment')).getByText('D pays you')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'See all payments, 1 payment' }));
  const others = screen.getByTestId('between-others');
  expect(within(others).getByText('Between others')).toBeOnTheScreen();
  expect(within(others).getByText('B pays A')).toBeOnTheScreen();
  expect(within(others).queryByText(/D pays/)).not.toBeOnTheScreen();
  expect(screen.getByTestId('expense-mine-e1')).toHaveTextContent('Not involved');
  h.db.kill();
});

test("Home's Hide amounts hides the group screen's amounts too, and the eye here shows them again", async () => {
  await AsyncStorage.setItem('monisplit.home.hideAmounts.v1', '1');
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1' })); // I am B
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 5
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

  await waitFor(() => expect(screen.getByTestId('group-balance-amount')).toHaveTextContent('••••'));
  expect(screen.getByLabelText('You owe Amounts hidden')).toBeOnTheScreen();
  expect(screen.getByTestId('dashboard-total')).toHaveTextContent('••••');
  expect(screen.getByLabelText('You pay A, Amounts hidden')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'I paid A Amounts hidden' })).toBeOnTheScreen();
  expect(screen.getByTestId('expense-amount-e1')).toHaveTextContent('••••');
  expect(screen.getByTestId('expense-mine-e1')).toHaveTextContent('You owe ••••');
  expect(screen.getByRole('button', { name: /^Dinner, Amounts hidden, paid by A, .*, You owe Amounts hidden$/ })).toBeOnTheScreen();
  expect(screen.queryByText(/₹/)).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Show amounts' }));
  expect(screen.getByTestId('group-balance-amount')).toHaveTextContent('₹5.00');
  expect(screen.getByTestId('expense-mine-e1')).toHaveTextContent('You owe ₹5.00');
  expect(await readHideAmounts()).toBe(false); // the same preference as Home's
  h.db.kill();
});

test('Hide amounts on the group screen applies at once to a Home screen that stays mounted (review P2)', async () => {
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1' }));
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  const user = userEvent.setup();
  // Home stays mounted under the group screen in the stack (src/app/_layout.tsx): render both together.
  await render(<><HomeScreen /><GroupScreen groupId="g1" /></>, { wrapper: h.wrapper });
  const home = await screen.findByTestId('home');
  await waitFor(() => expect(within(home).queryAllByText(/₹/).length).toBeGreaterThan(0));

  await user.press(screen.getByTestId('group-hide-amounts'));
  expect(within(home).queryAllByText(/₹/)).toHaveLength(0);
  expect(within(home).getAllByText('••••').length).toBeGreaterThan(0);

  await user.press(within(home).getByTestId('home-hide-amounts'));
  expect(screen.getByTestId('group-balance-amount')).toHaveTextContent('₹5.00');
  h.db.kill();
});
