import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import { markCoachSeen } from '../../src/features/app/coachStore';
import { markWhatsNewSeen } from '../../src/features/app/whatsNewStore';
import { CloudSampleNotice } from '../../src/features/groups/CloudSampleNotice';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';
import { TIPS } from '../../src/help/tips';

beforeEach(async () => {
  await AsyncStorage.clear();
  await markWhatsNewSeen();
  await markCoachSeen('firstGroup');
});

test('people who already have groups can start a sample from Settings > Help', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  const create = jest.fn(async () => ({ ok: false as const, code: 'OFFLINE' as const }));
  (h.app.actions as { createSampleGroup: unknown }).createSampleGroup = create;
  const user = userEvent.setup();
  await render(<HomeScreen />, { wrapper: h.wrapper });
  await screen.findByText('Your groups');
  expect(screen.queryByTestId('try-sample')).not.toBeOnTheScreen();
  await user.press(screen.getByTestId('settings'));
  await user.press(await screen.findByTestId('settings-help'));
  await user.press(await screen.findByTestId('settings-try-sample'));
  expect(create).toHaveBeenCalledTimes(1);
  expect(await screen.findByText(/offline|connection|internet/i)).toBeOnTheScreen();
});

test('Help opened from the sample tip shows the answer and the button together', async () => {
  const h = await makeApp();
  const onTry = jest.fn();
  await render(<SettingsSheet onClose={() => undefined} helpEntry="sample" onTrySample={onTry} />, { wrapper: h.wrapper });
  expect(screen.getByText(/made-up beach trip/)).toBeOnTheScreen();
  await userEvent.setup().press(screen.getByTestId('settings-try-sample'));
  expect(onTry).toHaveBeenCalled();
  expect(TIPS.at(-1)?.help).toBe('sample');
});

test('no sample button when one cannot be made', async () => {
  const h = await makeApp();
  await render(<SettingsSheet onClose={() => undefined} helpEntry="sample" />, { wrapper: h.wrapper });
  expect(screen.queryByTestId('settings-try-sample')).not.toBeOnTheScreen();
});

test('the sample notice deletes only after a second tap, then leaves the group', async () => {
  const h = await makeApp();
  const del = jest.fn(async () => ({ ok: true as const, value: null }));
  (h.app.actions as { deleteSampleGroup: unknown }).deleteSampleGroup = del;
  const onDeleted = jest.fn();
  const user = userEvent.setup();
  await render(<CloudSampleNotice groupId="sample-abc" onDeleted={onDeleted} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('cloud-sample-delete'));
  expect(del).not.toHaveBeenCalled();
  await user.press(screen.getByTestId('cloud-sample-delete-cancel'));
  await user.press(screen.getByTestId('cloud-sample-delete'));
  await user.press(screen.getByTestId('cloud-sample-delete-confirm'));
  expect(del).toHaveBeenCalledWith('sample-abc');
  expect(onDeleted).toHaveBeenCalled();
});
