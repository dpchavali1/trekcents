import { makeApp } from './testApp';
import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { wipeAllData } from '../../src/data/wipe';
import { readRelockAfter, RELOCK_AFTER_MS, shouldRelock } from '../../src/security/appLock';
import { AppLockGate, useAppLock } from '../../src/security/AppLockGate';
import { ThemeProvider } from '../../src/theme';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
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
  (LocalAuthentication.getEnrolledLevelAsync as jest.Mock).mockResolvedValueOnce(0);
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

test('a PIN-only phone can enable app lock without enrolled biometrics', async () => {
  (LocalAuthentication.getEnrolledLevelAsync as jest.Mock).mockResolvedValueOnce(1);
  gate();
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  await act(async () => { fireEvent.press(screen.getByTestId('toggle')); });
  expect(screen.getByTestId('toggle').props.children).toBe('on');
});

test('a failed settings read keeps private screens covered and offers a retry', async () => {
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('storage unavailable'));
  auth.mockResolvedValueOnce({ success: false });
  gate();
  await waitFor(() => expect(screen.getByTestId('retry-lock')).toBeTruthy());
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  expect(auth).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByTestId('retry-lock')); });
  await waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
});

test('clear() turns the lock off and forgets it without asking the phone to confirm', async () => {
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  function Clear() {
    const lock = useAppLock();
    return <Text testID="clear" onPress={() => void lock.clear()}>{lock.enabled ? 'on' : 'off'}</Text>;
  }
  render(<ThemeProvider scheme="light"><AppLockGate><Clear /></AppLockGate></ThemeProvider>);
  await waitFor(() => expect(auth).toHaveBeenCalledTimes(1)); // the launch unlock
  await waitFor(() => expect(screen.getByTestId('clear').props.children).toBe('on'));
  auth.mockClear();
  await act(async () => { fireEvent.press(screen.getByTestId('clear')); });
  await waitFor(() => expect(screen.getByTestId('clear').props.children).toBe('off'));
  expect(auth).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem('trekcents.appLock.v1')).toBeNull();
});

test('the relock delay is the chosen one, and only a longer delay needs the phone to confirm', async () => {
  expect(shouldRelock(true, 1000, 1000, 0)).toBe(true);
  expect(shouldRelock(true, 1000, 1000 + 299_999, 300_000)).toBe(false);
  expect(shouldRelock(true, 1000, 1000 + 300_000, 300_000)).toBe(true);
  expect(await readRelockAfter()).toBe(RELOCK_AFTER_MS);
  await AsyncStorage.setItem('trekcents.appLock.delay.v1', '12345');
  expect(await readRelockAfter()).toBe(RELOCK_AFTER_MS);

  await AsyncStorage.removeItem('trekcents.appLock.delay.v1');
  let api: ReturnType<typeof useAppLock> | null = null;
  const Probe = () => { api = useAppLock(); return <Text testID="delay">{String(api.relockAfter)}</Text>; };
  render(<ThemeProvider scheme="light"><AppLockGate><Probe /></AppLockGate></ThemeProvider>);
  await waitFor(() => expect(screen.getByTestId('delay').props.children).toBe(String(RELOCK_AFTER_MS)));

  await act(async () => { expect(await api!.setRelockAfter(0)).toBe('ok'); });
  expect(auth).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem('trekcents.appLock.delay.v1')).toBe('0');

  auth.mockResolvedValueOnce({ success: false });
  await act(async () => { expect(await api!.setRelockAfter(300_000)).toBe('failed'); });
  expect(screen.getByTestId('delay').props.children).toBe('0');

  await act(async () => { expect(await api!.setRelockAfter(300_000)).toBe('ok'); });
  expect(auth).toHaveBeenCalledTimes(2);
  expect(await readRelockAfter()).toBe(300_000);

  await act(async () => { await api!.clear(); });
  expect(await AsyncStorage.getItem('trekcents.appLock.delay.v1')).toBeNull();
  expect(screen.getByTestId('delay').props.children).toBe(String(RELOCK_AFTER_MS));
});
