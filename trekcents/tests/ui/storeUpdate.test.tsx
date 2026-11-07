// Soft store-update prompt: Play's in-app update on Android, the App Store on iOS. Never blocks, never throws.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { isNewerVersion } from '../../src/config/minVersion';
import { findStoreUpdate, startStoreUpdate, type StoreUpdateDeps } from '../../src/features/app/storeUpdate';
import { UpdateBanner } from '../../src/features/app/UpdateBanner';

function deps(over: Partial<StoreUpdateDeps> & { info?: { updateAvailable: boolean; storeVersion?: string | null } } = {}) {
  let dismissed: string | null = null;
  const started: (boolean | undefined)[] = [];
  const d: StoreUpdateDeps = {
    check: async () => over.info ?? { updateAvailable: true, storeVersion: '1.1.0' },
    start: async (immediate) => { started.push(immediate); return true; },
    currentVersion: () => '1.0.0',
    platform: 'ios',
    dismissed: { get: async () => dismissed, set: async (v) => { dismissed = v; } },
    ...over,
  };
  return { d, started, dismissedValue: () => dismissed };
}

test('version comparison: only a positively newer valid version counts', () => {
  expect(isNewerVersion('1.0.1', '1.0.0')).toBe(true);
  expect(isNewerVersion('1.10', '1.9.9')).toBe(true);
  expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
  expect(isNewerVersion('0.9', '1.0.0')).toBe(false);
  expect(isNewerVersion('garbage', '1.0.0')).toBe(false);
  expect(isNewerVersion('1.1', undefined)).toBe(false);
});

test('iOS offers the App Store version only when it is newer than this build', async () => {
  expect(await findStoreUpdate(deps().d)).toBe('1.1.0');
  expect(await findStoreUpdate(deps({ info: { updateAvailable: true, storeVersion: '1.0.0' } }).d)).toBeNull();
  expect(await findStoreUpdate(deps({ info: { updateAvailable: false, storeVersion: '1.1.0' } }).d)).toBeNull();
});

test('Android trusts Play (its store version is a version code); web never checks', async () => {
  expect(await findStoreUpdate(deps({ platform: 'android', info: { updateAvailable: true, storeVersion: '12' } }).d)).toBe('12');
  expect(await findStoreUpdate(deps({ platform: 'android', info: { updateAvailable: false } }).d)).toBeNull();
  let checked = false;
  expect(await findStoreUpdate(deps({ platform: 'web', check: async () => { checked = true; return { updateAvailable: true }; } }).d)).toBeNull();
  expect(checked).toBe(false);
});

test('a failing store check (sideloaded, offline) means no prompt, not an error', async () => {
  expect(await findStoreUpdate(deps({ check: async () => { throw new Error('ERROR_APP_NOT_OWNED'); } }).d)).toBeNull();
});

test('the banner starts the store update, and Not now hides that version for good', async () => {
  const h = deps();
  const view = await render(<UpdateBanner deps={h.d} />);
  expect(await screen.findByText('A new version of MoniSplit is available.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('update-start')); });
  expect(h.started).toEqual([true]);
  expect(screen.queryByTestId('update-failed')).toBeNull();

  await act(async () => { fireEvent.press(screen.getByTestId('update-later')); });
  expect(screen.queryByTestId('update-banner')).toBeNull();
  expect(h.dismissedValue()).toBe('1.1.0');
  await view.unmount();
  await render(<UpdateBanner deps={h.d} />);
  await act(async () => {});
  expect(screen.queryByTestId('update-banner')).toBeNull();
});

test('if the store cannot be opened, the banner says so and stays', async () => {
  const h = deps({ start: async () => { throw new Error('no store'); } });
  await render(<UpdateBanner deps={h.d} />);
  await act(async () => { fireEvent.press(await screen.findByTestId('update-start')); });
  expect(screen.getByTestId('update-failed')).toBeTruthy();
  expect(screen.getByTestId('update-banner')).toBeTruthy();
});

test('Android falls back to an allowed update type when Play disallows an immediate one', async () => {
  const flexibleOnly = deps({ check: async () => ({ updateAvailable: true, storeVersion: '7', immediateAllowed: false }) });
  expect(await startStoreUpdate(flexibleOnly.d)).toBe(true);
  expect(flexibleOnly.started).toEqual([undefined]);
  const immediateOk = deps({ check: async () => ({ updateAvailable: true, storeVersion: '7', immediateAllowed: true }) });
  await startStoreUpdate(immediateOk.d);
  expect(immediateOk.started).toEqual([true]);
});
