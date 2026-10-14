import { makeApp } from '../ui/testApp';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { ShareImportScreen } from '../../src/features/sharing/ShareImportScreen';
import { AppLockGate } from '../../src/security/AppLockGate';

const mockPayloads = jest.fn();
const mockClear = jest.fn();
jest.mock('expo-sharing', () => ({
  useIncomingShare: () => ({ sharedPayloads: mockPayloads() }),
  clearSharedPayloads: () => mockClear(),
}));
jest.mock('expo-file-system', () => ({
  File: class {},
  Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } },
}));
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const auth = LocalAuthentication.authenticateAsync as jest.Mock;

const SMS = 'INR 1,850.00 spent at UBER using card ending 1234.';
beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  auth.mockReset();
  auth.mockResolvedValue({ success: true });
  mockClear.mockClear();
  (router.replace as jest.Mock).mockClear();
  mockPayloads.mockReturnValue([{ value: SMS, shareType: 'text', mimeType: 'text/plain' }]);
});

test('the shared payload is not read or shown while the app lock is up, only after unlock', async () => {
  const h = await makeApp();
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  auth.mockResolvedValueOnce({ success: false });
  await render(<h.wrapper><AppLockGate><ShareImportScreen /></AppLockGate></h.wrapper>);
  await waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  // Hidden elements included: the payload must be absent from the tree, not merely covered.
  const all = { includeHiddenElements: true };
  expect(screen.getByTestId('share-locked', all)).toBeTruthy();
  expect(screen.queryByText(/Uber/, all)).toBeNull();
  expect(screen.queryByTestId('share-import', all)).toBeNull();
  await act(async () => { fireEvent.press(screen.getByTestId('unlock')); });
  await waitFor(() => expect(screen.getByTestId('share-import')).toBeTruthy());
  expect(screen.getByText(/Uber/)).toBeTruthy();
});

test('two shared items are refused with translated copy and nothing is parsed', async () => {
  const h = await makeApp();
  mockPayloads.mockReturnValue([{ value: SMS, shareType: 'text' }, { value: SMS, shareType: 'text' }]);
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('Share one item at a time.')).toBeTruthy();
  expect(screen.queryByText(/Uber/)).toBeNull();
});

test('a view-only group is listed disabled and cannot be chosen', async () => {
  const h = await makeApp({ role: 'viewer' });
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('No group is available for adding expenses.')).toBeTruthy();
  expect(screen.getByText(/View only/)).toBeTruthy();
  expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBe(true);
});

test('Cancel clears the pending payload and writes nothing', async () => {
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByTestId('share-import');
  await fireEvent.press(screen.getByText('Cancel'));
  expect(mockClear).toHaveBeenCalled();
  expect(router.replace).toHaveBeenCalledWith('/');
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
});

test('a new shared payload replaces the one on screen', async () => {
  const h = await makeApp();
  const view = await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText(/Uber/)).toBeTruthy();
  mockPayloads.mockReturnValue([{ value: 'USD 42.18 charged at COSTCO.', shareType: 'text' }]);
  await view.rerender(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText(/Costco/)).toBeTruthy();
  expect(screen.queryByText(/Uber/)).toBeNull();
});

test.each([
  ['Payment of Rs 5,000 has been credited to your credit card XX1234.', /card bill payment/],
  ['Refund of INR 300 from ZOMATO processed.', /looks like a refund/],
  ['You received INR 2,500 from Ravi.', /money received/],
])('a non-expense share explains why: %s', async (value, copy) => {
  const h = await makeApp();
  mockPayloads.mockReturnValue([{ value, shareType: 'text' }]);
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByTestId('share-import');
  if (!screen.queryByText(copy)) await fireEvent.press(screen.getByTestId('share-review'));
  expect(await screen.findByText(copy)).toBeTruthy();
});
