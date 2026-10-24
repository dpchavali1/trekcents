import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';

jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn(), clearSharedPayloads: jest.fn() }));
const mockWrite = jest.fn();
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache/' },
  File: class { uri: string; constructor(...parts: string[]) { this.uri = parts.join(''); } write = (...a: unknown[]) => mockWrite(...a); },
}));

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

async function openHelp() {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Help and about' }));
  return user;
}

describe('Share MoniSplit', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Share } = require('react-native');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Clipboard = require('expo-clipboard');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mockSharing = require('expo-sharing');
  beforeEach(() => {
    jest.clearAllMocks();
    mockWrite.mockReset();
    mockSharing.isAvailableAsync.mockResolvedValue(true);
    mockSharing.shareAsync.mockResolvedValue(undefined);
  });

  test('shares the card image and copies the text with the smart link and both store links', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const user = await openHelp();
    await user.press(screen.getByTestId('help-share-app'));
    await waitFor(() => expect(mockSharing.shareAsync).toHaveBeenCalledTimes(1));
    expect(mockSharing.shareAsync).toHaveBeenCalledWith('file:///cache/MoniSplit.png', expect.objectContaining({ mimeType: 'image/png' }));
    expect(share).not.toHaveBeenCalled();
    const text = Clipboard.setStringAsync.mock.calls[0][0] as string;
    expect(text).toContain('https://monisplit.com/get');
    expect(text).toContain('Android: https://play.google.com/store/apps/details?id=com.trekcents.app');
    expect(text).toMatch(/iPhone: https:\/\/apps\.apple\.com\/app\/monisplit\/id\d+/);
    expect(await screen.findByText(/Link copied/)).toBeOnTheScreen();
    share.mockRestore();
  });

  test('falls back to the text share when sharing files is unavailable', async () => {
    mockSharing.isAvailableAsync.mockResolvedValue(false);
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const user = await openHelp();
    await user.press(screen.getByTestId('help-share-app'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const { message } = share.mock.calls[0][0] as { message: string };
    expect(message).toContain('https://monisplit.com/get');
    expect(message).toContain('Android: https://play.google.com/store/apps/details?id=com.trekcents.app');
    expect(mockSharing.shareAsync).not.toHaveBeenCalled();
    expect(screen.queryByText(/Link copied/)).toBeNull();
    share.mockRestore();
  });

  test('writes the embedded card as a real PNG to the cache before sharing', async () => {
    const user = await openHelp();
    await user.press(screen.getByTestId('help-share-app'));
    await waitFor(() => expect(mockSharing.shareAsync).toHaveBeenCalledTimes(1));
    const [data, opts] = mockWrite.mock.calls[0];
    expect(opts).toEqual({ encoding: 'base64' });
    expect(Buffer.from(data as string, 'base64').subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  });

  test('falls back to the text share and reports the failing step when the card cannot be written', async () => {
    mockWrite.mockImplementation(() => { throw new Error('URI is not absolute'); });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const user = await openHelp();
    await user.press(screen.getByTestId('help-share-app'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(mockSharing.shareAsync).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[trekcents] share_app_failed', 'prepare_card', 'unknown');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('not absolute');
    warn.mockRestore();
    share.mockRestore();
  });

  test('falls back to the text share and reports the step when the image share sheet fails', async () => {
    mockSharing.shareAsync.mockRejectedValueOnce(new Error('no sheet'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const user = await openHelp();
    await user.press(screen.getByTestId('help-share-app'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(warn).toHaveBeenCalledWith('[trekcents] share_app_failed', 'share_image', 'unknown');
    warn.mockRestore();
    share.mockRestore();
  });
});
