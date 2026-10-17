import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import { readCoachDue } from '../../src/features/app/coachStore';
import { HomeScreen } from '../../src/features/groups/HomeScreen';

beforeEach(async () => { await AsyncStorage.clear(); });

describe('first group coach (Home)', () => {
  test('shows when due, dismiss persists, does not return after a remount', async () => {
    const h = await makeApp();
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
    const user = userEvent.setup();
    const first = await render(<HomeScreen />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('coach-firstGroup')).toBeOnTheScreen();
    await user.press(screen.getByTestId('coach-firstGroup-close'));
    expect(screen.queryByTestId('coach-firstGroup')).not.toBeOnTheScreen();
    expect(await readCoachDue('firstGroup')).toBe(false);
    first.unmount();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await screen.findByText('Your groups');
    expect(screen.queryByTestId('coach-firstGroup')).not.toBeOnTheScreen();
  });
});

