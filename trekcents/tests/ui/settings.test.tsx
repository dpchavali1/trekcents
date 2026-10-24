import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('Settings groups controls and saves the selected appearance', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Appearance and language' }));
  await user.press(screen.getByTestId('theme-dark'));
  expect(screen.getByTestId('theme-dark')).toBeSelected();
  expect(await AsyncStorage.getItem('monisplit.theme.v1')).toBe('dark');
  await user.press(screen.getByTestId('settings-back'));
  await user.press(screen.getByRole('button', { name: 'Data and sync' }));
  expect(screen.getByText(/No changes waiting to upload from this phone|waiting to upload/)).toBeOnTheScreen();
});

test('Privacy and security, and Help, open the published privacy policy', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Linking } = require('react-native');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Privacy and security' }));
  await user.press(screen.getByTestId('privacy-policy'));
  await user.press(screen.getByTestId('settings-back'));
  await user.press(screen.getByRole('button', { name: 'Help and about' }));
  await user.press(screen.getByTestId('help-privacy-policy'));
  expect(open.mock.calls).toEqual([['https://monisplit.com/privacy'], ['https://monisplit.com/privacy']]);
  open.mockRestore();
});

test('default currency initializes a new group without changing existing group data', async () => {
  await AsyncStorage.clear();
  const h = await makeApp();
  const user = userEvent.setup();
  const settings = await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Expense preferences' }));
  await user.press(screen.getByTestId('default-currency'));
  await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));
  await waitFor(() => expect(screen.getByText('Default currency for new groups: USD')).toBeOnTheScreen());
  await settings.unmount();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={jest.fn()} />, { wrapper: h.wrapper });
  await waitFor(() => expect(screen.getByTestId('currency-USD')).toBeSelected());
  expect((await h.app.groups.groupDetail('u1', 'g1'))?.group.groupCurrencyCode).toBe('INR');
});

test('Help and about can share MoniSplit with the smart link and both store links', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Share } = require('react-native');
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Help and about' }));
  await user.press(screen.getByTestId('help-share-app'));
  expect(share).toHaveBeenCalledTimes(1);
  const { message } = share.mock.calls[0][0] as { message: string };
  expect(message).toContain('https://monisplit.com/get');
  expect(message).toContain('Android: https://play.google.com/store/apps/details?id=com.trekcents.app');
  expect(message).toMatch(/iPhone: https:\/\/apps\.apple\.com\/app\/monisplit\/id\d+/);
  share.mockRestore();
});
