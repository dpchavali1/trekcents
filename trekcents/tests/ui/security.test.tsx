import { makeApp } from './testApp';
import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { wipeAllData } from '../../src/data/wipe';
import { RELOCK_AFTER_MS, shouldRelock } from '../../src/security/appLock';
import { AppLockGate, useAppLock } from '../../src/security/AppLockGate';
import { ThemeProvider } from '../../src/theme';

jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const auth = LocalAuthentication.authenticateAsync as jest.Mock;

beforeEach(async () => { await AsyncStorage.clear(); auth.mockClear(); auth.mockResolvedValue({ success: true }); });

test('relocks only when enabled and away for the grace period', () => {
  expect(shouldRelock(false, 0, RELOCK_AFTER_MS * 2)).toBe(false);
  expect(shouldRelock(true, null, 10)).toBe(false);
  expect(shouldRelock(true, 1000, 1000 + RELOCK_AFTER_MS - 1)).toBe(false);
  expect(shouldRelock(true, 1000, 1000 + RELOCK_AFTER_MS)).toBe(true);
});

function Toggle() {
  const lock = useAppLock();
  return <Text testID="toggle" onPress={() => void lock.setEnabled(!lock.enabled)}>{lock.enabled ? 'on' : 'off'}</Text>;
}
const gate = () => render(<ThemeProvider scheme="light"><AppLockGate><Toggle /></AppLockGate></ThemeProvider>);

test('with the lock off the app opens without a prompt; turning it on needs the phone to confirm', async () => {
  gate();
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  expect(auth).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByTestId('toggle')); });
  await waitFor(() => expect(screen.getByTestId('toggle').props.children).toBe('on'));
  expect(auth).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem('trekcents.appLock.v1')).toBe('1');
});

test('a failed confirmation leaves the lock setting unchanged', async () => {
  auth.mockResolvedValue({ success: false });
  gate();
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  await act(async () => { fireEvent.press(screen.getByTestId('toggle')); });
  expect(screen.getByTestId('toggle').props.children).toBe('off');
  expect(await AsyncStorage.getItem('trekcents.appLock.v1')).toBeNull();
});

test('no screen lock on the phone: refuses to turn the lock on', async () => {
  (LocalAuthentication.isEnrolledAsync as jest.Mock).mockResolvedValueOnce(false);
  gate();
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  await act(async () => { fireEvent.press(screen.getByTestId('toggle')); });
  expect(auth).not.toHaveBeenCalled();
  expect(screen.getByTestId('toggle').props.children).toBe('off');
});

test('a stored lock starts locked and unlocks only after the phone confirms', async () => {
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  auth.mockResolvedValueOnce({ success: false });
  gate();
  await waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('unlock')); });
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
});

test('delete all data empties every trip table', async () => {
  const h = await makeApp();
  expect(await h.app.groups.activeGroupIds('u1')).toContain('g1');
  await wipeAllData(h.db);
  expect(await h.app.groups.activeGroupIds('u1')).toEqual([]);
  expect(await h.app.repo.listExpenses('u1', 'g1')).toEqual([]);
  expect(await h.app.repo.listParticipants('u1', 'g1')).toEqual([]);
  h.db.kill();
});
