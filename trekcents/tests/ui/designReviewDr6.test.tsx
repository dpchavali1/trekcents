// Design review DR-6 (docs/design-review-2026-11-11): Scan bill from Home opens the scan sheet when the Add expense
// card's modal reports it is up (Sheet onShow, not a fixed timer), and goes straight on to the camera once.
import { makeApp } from './testApp';
import { act, render, screen } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import { Sheet } from '../../src/components/Sheet';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

const mockCamera = jest.fn(async () => false);
jest.mock('../../src/features/expenses/receiptPicker', () => ({
  ...jest.requireActual('../../src/features/expenses/receiptPicker'),
  requestCameraAccess: () => mockCamera(),
}));

beforeEach(() => mockCamera.mockClear());

type HostNode = { props: Record<string, unknown>; parent: HostNode | null };
// The nearest native Modal above an element. The test renderer never "shows" a Modal, so tests call onShow themselves.
function showModalAbove(target: unknown): void {
  let node = target as HostNode | null;
  while (node && !('onRequestClose' in node.props)) node = node.parent;
  const onShow = node?.props.onShow;
  if (typeof onShow !== 'function') throw new Error('no Modal with onShow above this element');
  onShow();
}

test('Sheet passes onShow to its native Modal', async () => {
  const h = await makeApp();
  const onShow = jest.fn();
  await render(<Sheet visible title="T" onClose={() => undefined} onShow={onShow}><Text>inside</Text></Sheet>, { wrapper: h.wrapper });
  showModalAbove(screen.getByText('inside'));
  expect(onShow).toHaveBeenCalledTimes(1);
  h.db.kill();
});

test('Scan bill: the scan sheet waits for the card to be shown, then starts the camera once', async () => {
  jest.useFakeTimers();
  try {
    const h = await makeApp();
    await render(<GroupScreen groupId="g1" startScan />, { wrapper: h.wrapper });
    const entry = await screen.findByTestId('entry-sheet');
    // No timer opens it: nothing happens until the card's modal says it is up.
    await act(async () => { jest.advanceTimersByTime(2000); });
    expect(screen.queryByTestId('photo-sheet')).not.toBeOnTheScreen();
    await act(async () => { showModalAbove(entry); });
    const photo = await screen.findByTestId('photo-sheet');
    expect(mockCamera).not.toHaveBeenCalled();
    await act(async () => { showModalAbove(photo); });
    expect(mockCamera).toHaveBeenCalledTimes(1);
    // Camera access was refused: the sheet stays with its explanation, and showing it again does not retry by itself.
    expect(await screen.findByText(/Camera access is off/)).toBeOnTheScreen();
    await act(async () => { showModalAbove(screen.getByTestId('photo-sheet')); });
    expect(mockCamera).toHaveBeenCalledTimes(1);
    h.db.kill();
  } finally {
    jest.useRealTimers();
  }
});
