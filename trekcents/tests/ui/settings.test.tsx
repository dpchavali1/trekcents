import AsyncStorage from '@react-native-async-storage/async-storage';
import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';

jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('Settings groups controls and saves the selected appearance', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  expect(screen.getByRole('button', { name: 'Appearance' })).toHaveAccessibilityValue({ text: 'System' });
  await user.press(screen.getByRole('button', { name: 'Appearance' }));
  await user.press(screen.getByTestId('theme-dark'));
  expect(screen.getByTestId('theme-dark')).toBeSelected();
  expect(await AsyncStorage.getItem('monisplit.theme.v1')).toBe('dark');
  await user.press(screen.getByTestId('settings-sheet-back'));
  expect(screen.getByRole('button', { name: 'Appearance' })).toHaveAccessibilityValue({ text: 'Dark' });
  await user.press(screen.getByRole('button', { name: 'Data and sync' }));
  expect(screen.getByText(/No changes waiting to upload from this phone|waiting to upload/)).toBeOnTheScreen();
});

test('About opens the published privacy policy', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Linking } = require('react-native');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'About MoniSplit' }));
  await user.press(screen.getByTestId('about-privacy-policy'));
  expect(open.mock.calls).toEqual([['https://monisplit.com/privacy']]);
  open.mockRestore();
});

test('default currency initializes a new group without changing existing group data', async () => {
  await AsyncStorage.clear();
  const h = await makeApp();
  const user = userEvent.setup();
  const settings = await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('default-currency'));
  await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));
  await waitFor(() => expect(screen.getByTestId('default-currency')).toHaveAccessibilityValue({ text: 'USD' }));
  await settings.unmount();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={jest.fn()} />, { wrapper: h.wrapper });
  await waitFor(() => expect(screen.getByTestId('currency-USD')).toBeSelected());
  expect((await h.app.groups.groupDetail('u1', 'g1'))?.group.groupCurrencyCode).toBe('INR');
});

async function openAbout() {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'About MoniSplit' }));
  return user;
}

// Share MoniSplit lives once, on the Settings hub (the About screen keeps only the QR code).
async function openHub() {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  return user;
}

describe('Share MoniSplit', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Share } = require('react-native');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useKeepAwake } = require('expo-keep-awake');
  beforeEach(() => jest.clearAllMocks());

  test('shares one message with the smart link, so the chat app draws the preview card', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    const user = await openHub();
    await user.press(screen.getByTestId('settings-share'));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const { message } = share.mock.calls[0][0] as { message: string };
    expect(message).toBe('Try MoniSplit. Shared expenses, without the work.\nhttps://monisplit.com/get');
    expect(screen.queryByText(/Couldn't open sharing/)).toBeNull();
    share.mockRestore();
  });

  test('shows the link to send by hand and reports the step when the share sheet fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const share = jest.spyOn(Share, 'share').mockRejectedValue(new Error('no sheet'));
    const user = await openHub();
    await user.press(screen.getByTestId('settings-share'));
    expect(await screen.findByText("Couldn't open sharing. Send this link instead: https://monisplit.com/get")).toBeOnTheScreen();
    expect(warn).toHaveBeenCalledWith('[trekcents] share_app_failed', 'share_text', 'unknown');
    warn.mockRestore();
    share.mockRestore();
  });

  test('Show QR code draws the smart-link QR, keeps the screen awake, and goes back to About', async () => {
    const user = await openAbout();
    await user.press(screen.getByTestId('about-show-qr'));
    expect(screen.getByRole('image', { name: 'QR code for https://monisplit.com/get' })).toBeOnTheScreen();
    expect(screen.getByText(/point their phone camera at this code/)).toBeOnTheScreen();
    expect(useKeepAwake).toHaveBeenCalled();
    await user.press(screen.getByTestId('settings-sheet-back'));
    expect(screen.getByTestId('about-show-qr')).toBeOnTheScreen();
  });
});

test('Help and About are separate: Help has the topics and a way to reach us, About has the version', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Help and tips' }));
  expect(screen.getByTestId('help-topic-start')).toBeOnTheScreen();
  expect(screen.getByTestId('help-contact')).toBeOnTheScreen();
  expect(screen.queryByTestId('about-version')).toBeNull();
  await user.press(screen.getByTestId('settings-sheet-back'));
  await user.press(screen.getByRole('button', { name: 'About MoniSplit' }));
  expect(screen.getByTestId('about-version')).toBeOnTheScreen();
  expect(screen.queryByTestId('help-search')).toBeNull();
});

test('the hub shows the account, sync state and switches without opening anything', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  expect(screen.getByTestId('settings-account')).toBeOnTheScreen();
  // An empty upload queue alone is not "Up to date": no sync pass has confirmed it in this test.
  await waitFor(() => expect(screen.getByRole('button', { name: 'Data and sync' })).toHaveAccessibilityValue({ text: 'Not synced yet' }));
  expect(screen.getByRole('switch', { name: 'App lock' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Language' })).toHaveAccessibilityValue({ text: 'English' });
  await user.press(screen.getByTestId('settings-language'));
  expect(screen.getByTestId('language-en')).toBeSelected();
  expect(screen.getByTestId('settings-sheet-back')).toBeOnTheScreen();
  await user.press(screen.getByTestId('settings-sheet-back'));
  expect(screen.getByTestId('settings-account')).toBeOnTheScreen();
});

test('a failed or offline upload is named on the hub instead of just counting the changes it left waiting', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { recordSync } = require('../../src/data/syncStatus');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { expenseInput } = require('../data/harness');
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // a change the failed pass left queued
  expect(await h.app.repo.pendingOperationCount('u1')).toBeGreaterThan(0);
  recordSync('failed', Date.now());
  const view = await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Data and sync' })).toHaveAccessibilityValue({ text: 'Upload failed' }));
  await view.unmount();
  recordSync('offline', Date.now());
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Data and sync' })).toHaveAccessibilityValue({ text: 'Offline' }));
});

test('Data and sync keeps the routine actions first and the red removals last; Notifications shows the permission as a value', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-data'));
  const ids = screen.getAllByRole('button').map((b) => b.props.testID).filter((id) => ['settings-sync', 'copy-support-info', 'wipe-data', 'reset-app'].includes(id));
  expect(ids).toEqual(['settings-sync', 'copy-support-info', 'wipe-data', 'reset-app']);
  expect(screen.getByRole('header', { name: 'Remove from this phone' })).toBeOnTheScreen();
  await user.press(screen.getByTestId('wipe-data'));
  expect(screen.getByTestId('confirm-wipe')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Keep my data' }));
  await user.press(screen.getByTestId('settings-sheet-back'));
  await user.press(screen.getByTestId('settings-notifications'));
  await waitFor(() => expect(screen.getByTestId('notification-permission')).toHaveAccessibilityValue({ text: 'Unavailable' }));
});

test('Notifications: alert switches load from the server, save one topic at a time, and roll back a failed save', async () => {
  const stored = { expenses: true, joined: false, requests: true, payments: true, renamed: true };
  let fail: 'offline' | null = null;
  const calls: [string, unknown][] = [];
  const h = await makeApp({ call: async (name, data) => {
    calls.push([name, data]);
    if (name === 'v2GetNotificationPrefs') return { prefs: { ...stored } };
    if (name === 'v2SetNotificationPrefs') {
      if (fail) throw Object.assign(new Error('net'), { code: 'network-error' });
      Object.assign(stored, (data as { prefs: object }).prefs);
      return { prefs: { ...stored } };
    }
    return {};
  } });
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-notifications'));
  await waitFor(() => expect(screen.getByTestId('notify-expenses')).toBeChecked());
  expect(screen.getByTestId('notify-joined')).not.toBeChecked();
  for (const k of ['requests', 'payments', 'renamed']) expect(screen.getByTestId(`notify-${k}`)).toBeChecked();
  await user.press(screen.getByTestId('notify-expenses'));
  await waitFor(() => expect(calls).toContainEqual(['v2SetNotificationPrefs', { prefs: { expenses: false } }]));
  await waitFor(() => expect(screen.getByTestId('notify-expenses')).not.toBeChecked());
  expect(stored.expenses).toBe(false);
  fail = 'offline';
  await user.press(screen.getByTestId('notify-renamed'));
  await waitFor(() => expect(screen.getByTestId('notification-prefs-error')).toHaveTextContent(/offline/));
  expect(screen.getByTestId('notify-renamed')).toBeChecked();
  expect(stored.renamed).toBe(true);
});

test('Notifications: a failed load hides the switches and offers a retry', async () => {
  let up = false;
  const h = await makeApp({ call: async (name) => {
    if (name !== 'v2GetNotificationPrefs') return {};
    if (!up) throw Object.assign(new Error('net'), { code: 'network-error' });
    return { prefs: { expenses: true, joined: true, requests: true, payments: true, renamed: true } };
  } });
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-notifications'));
  await waitFor(() => expect(screen.getByText(/You're offline. Connect to the internet to see or change your alert choices./)).toBeOnTheScreen());
  expect(screen.queryByTestId('notify-expenses')).toBeNull();
  up = true;
  await user.press(screen.getByTestId('notification-prefs-retry'));
  await waitFor(() => expect(screen.getByTestId('notify-expenses')).toBeChecked());
});

test('Hide amounts in Settings is the same switch as Home and the group screen', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  expect(screen.getByTestId('toggle-hide-amounts')).not.toBeChecked();
  await user.press(screen.getByTestId('toggle-hide-amounts'));
  expect(screen.getByTestId('toggle-hide-amounts')).toBeChecked();
  await waitFor(async () => expect(await AsyncStorage.getItem('monisplit.home.hideAmounts.v1')).toBe('1'));
  await user.press(screen.getByTestId('toggle-hide-amounts'));
  await waitFor(async () => expect(await AsyncStorage.getItem('monisplit.home.hideAmounts.v1')).toBeNull());
});

describe('Check for updates', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { UpdateCheck } = require('../../src/features/settings/UpdateCheck');
  const deps = (check: () => Promise<{ updateAvailable: boolean; storeVersion?: string }>) => ({
    check, start: jest.fn(async () => true), currentVersion: () => '1.0.0', platform: 'ios',
    // A version dismissed on Home with "Not now" is still offered when asked for.
    dismissed: { get: async () => '1.1.0', set: async () => undefined },
  });
  const run = async (d: ReturnType<typeof deps>) => {
    const user = userEvent.setup();
    await render(<UpdateCheck deps={d} />);
    await user.press(screen.getByTestId('update-check-run'));
    return user;
  };
  test('says up to date', async () => {
    await run(deps(async () => ({ updateAvailable: false })));
    expect(await screen.findByTestId('update-check-current')).toBeOnTheScreen();
  });
  test('offers a newer version, even one dismissed on Home', async () => {
    const d = deps(async () => ({ updateAvailable: true, storeVersion: '1.1.0' }));
    const user = await run(d);
    await user.press(await screen.findByTestId('update-check-start'));
    expect(d.start).toHaveBeenCalled();
  });
  test('says it could not ask the store', async () => {
    await run(deps(async () => { throw new Error('offline'); }));
    expect(await screen.findByTestId('update-check-unknown')).toBeOnTheScreen();
  });
});
