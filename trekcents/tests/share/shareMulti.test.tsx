import { makeApp } from '../ui/testApp';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { ShareImportScreen } from '../../src/features/sharing/ShareImportScreen';

const mockPayloads = jest.fn();
jest.mock('expo-sharing', () => ({
  useIncomingShare: () => ({ sharedPayloads: mockPayloads() }),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  File: class {},
  Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } },
}));

const LIST = 'Starbucks\n-₹540.00\nOct 18, 2026\nShell Oil\n-₹4,210.00\nOct 17, 2026\nTarget\n-₹6,400.00\nOct 16, 2026';
beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  (router.replace as jest.Mock).mockClear();
  mockPayloads.mockReturnValue([{ value: LIST, shareType: 'text', mimeType: 'text/plain' }]);
});

test('a pasted list shows N expenses, none ticked, and reviews only the ticked ones in order', async () => {
  const h = await makeApp();
  await h.app.groups.setLastPayer('u1', 'g1', 'a');
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('3 expenses found')).toBeTruthy();
  for (const i of [0, 1, 2]) expect(screen.getByTestId(`share-multi-item-${i}`).props.accessibilityState.checked).toBe(false);
  await waitFor(() => expect(screen.getByTestId('share-multi-add').props.accessibilityState.disabled).toBe(true));

  await fireEvent.press(screen.getByTestId('share-multi-item-0'));
  await fireEvent.press(screen.getByTestId('share-multi-item-2'));
  await waitFor(() => expect(screen.getByTestId('share-multi-add').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByTestId('share-multi-add'));

  // A clear transaction gets the compact card: Add & next saves it and moves on without opening the form.
  expect(await screen.findByText('Review expense 1 of 2')).toBeTruthy();
  expect(await screen.findByTestId('share-batch-card')).toBeTruthy();
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0); // nothing is added until Add & next
  await fireEvent.press(screen.getByTestId('share-batch-add'));
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1));

  // The last one: Edit opens the full form.
  expect(await screen.findByText('Review expense 2 of 2')).toBeTruthy();
  expect(screen.getByText('Add & finish')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('share-batch-edit'));
  expect(await screen.findByDisplayValue('Target')).toBeTruthy();
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1);
  await fireEvent.press(screen.getByTestId('entry-save'));
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(2));
});

test('closing a review offers skip or stop; stopping with nothing added returns to the list', async () => {
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByText('3 expenses found');
  await fireEvent.press(screen.getByTestId('share-multi-all'));
  await waitFor(() => expect(screen.getByTestId('share-multi-add').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByTestId('share-multi-add'));
  await screen.findByText('Review expense 1 of 3');
  expect(screen.queryByTestId('share-batch-card')).toBeNull(); // payer not known: the full form, as before
  await fireEvent.press(await screen.findByTestId('entry-sheet-close'));
  await fireEvent.press(await screen.findByTestId('share-multi-stop'));
  expect(await screen.findByText('3 expenses found')).toBeTruthy();
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
});

test('a single transaction behaves as before (no list)', async () => {
  const h = await makeApp();
  mockPayloads.mockReturnValue([{ value: 'INR 1,850.00 spent at UBER using card ending 1234.', shareType: 'text' }]);
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText(/Uber/)).toBeTruthy();
  expect(screen.queryByTestId('share-multi-list')).toBeNull();
});

test('a pasted receipt is one expense with the receipt-total notice and no one-tap card', async () => {
  const h = await makeApp();
  mockPayloads.mockReturnValue([{ value: "Joe's Diner\n12 Main Street\nBurger ₹900.00\nSubtotal ₹900.00\nTax ₹80.00\nTotal ₹980.00\nThank you", shareType: 'text' }]);
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('Using the receipt total. Line items are not split.')).toBeTruthy();
  expect(screen.queryByTestId('share-multi-list')).toBeNull();
  expect(screen.queryByTestId('share-quick')).toBeNull();
});

test('Skip on the compact card moves to the next item without adding anything', async () => {
  const h = await makeApp();
  await h.app.groups.setLastPayer('u1', 'g1', 'a');
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByText('3 expenses found');
  await fireEvent.press(screen.getByTestId('share-multi-item-0'));
  await fireEvent.press(screen.getByTestId('share-multi-item-1'));
  await waitFor(() => expect(screen.getByTestId('share-multi-add').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByTestId('share-multi-add'));
  await screen.findByText('Review expense 1 of 2');
  await fireEvent.press(screen.getByTestId('share-batch-skip'));
  expect(await screen.findByText('Review expense 2 of 2')).toBeTruthy();
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
});
