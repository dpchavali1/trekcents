// The remote kill switch reaches a screen that is already showing: the entry point goes without a restart.
import { makeApp } from './testApp';
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { setRemoteOff } from '../../src/config/features';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

jest.mock('../../src/config/features', () => {
  process.env.EXPO_PUBLIC_FEATURES = 'recurringExpenses'; // read when the real module loads
  return jest.requireActual('../../src/config/features');
});

afterEach(() => setRemoteOff([]));

test('switching recurring expenses off removes its entry from an open group screen', async () => {
  const h = await makeApp({});
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await userEvent.setup().press(await screen.findByTestId('group-more'));
  expect(await screen.findByTestId('recurring-open')).toBeOnTheScreen();
  await act(async () => setRemoteOff(['recurringExpenses']));
  expect(screen.queryByTestId('recurring-open')).not.toBeOnTheScreen();
});
