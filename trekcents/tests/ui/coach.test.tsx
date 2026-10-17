import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import { CoachHint } from '../../src/features/app/CoachHint';
import { markCoachSeen, readCoachDue } from '../../src/features/app/coachStore';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';

beforeEach(async () => { await AsyncStorage.clear(); });

test('store: due until marked, per coach', async () => {
  expect(await readCoachDue('firstGroup')).toBe(true);
  await markCoachSeen('firstGroup');
  expect(await readCoachDue('firstGroup')).toBe(false);
  expect(await readCoachDue('firstExpense')).toBe(true);
});

test('a held-back coach stays hidden and is not consumed', async () => {
  await render(<CoachHint id="afterManual" text="Tip: share a payment screenshot to MoniSplit to add the next one faster." when={false} />);
  expect(screen.queryByTestId('coach-afterManual')).not.toBeOnTheScreen();
  expect(await readCoachDue('afterManual')).toBe(true);
});

describe('first expense coach (Group)', () => {
  test('shows on an empty group, dismiss persists, does not return', async () => {
    const h = await makeApp();
    await h.app.groups.dismissWhoAsk('u1', 'g1');
    const user = userEvent.setup();
    const first = await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('coach-firstExpense')).toBeOnTheScreen();
    await user.press(screen.getByTestId('coach-firstExpense-close'));
    expect(await readCoachDue('firstExpense')).toBe(false);
    first.unmount();
    // Let the unmounted screen's last reads finish before the next one starts.
    await new Promise<void>((r) => { jest.requireActual('timers').setImmediate(r); });
    const again = await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await screen.findByTestId('open-entry', {}, { timeout: 5000 });
    expect(screen.queryByTestId('coach-firstExpense')).not.toBeOnTheScreen();
    again.unmount();
  });
});

describe('after first manual expense coach', () => {
  test('shows once after a manual save, dismiss persists, does not return', async () => {
    const h = await makeApp();
    await h.app.groups.dismissWhoAsk('u1', 'g1');
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await screen.findByTestId('open-entry', {}, { timeout: 5000 });
    expect(screen.queryByTestId('coach-afterManual')).not.toBeOnTheScreen();
    await user.press(screen.getByTestId('open-entry'));
    await user.type(await screen.findByLabelText('Amount (INR)'), '10');
    await user.type(screen.getByLabelText('What was it for?'), 'Tea');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));
    await screen.findByText(/Saved on this phone/);
    await user.press(screen.getByTestId('entry-sheet-close'));
    expect(await screen.findByTestId('coach-afterManual')).toBeOnTheScreen();
    await user.press(screen.getByTestId('coach-afterManual-close'));
    expect(await readCoachDue('afterManual')).toBe(false);
  });
});
