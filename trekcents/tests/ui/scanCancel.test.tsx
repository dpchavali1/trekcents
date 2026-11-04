// Scan bill: the read shows its progress, can be stopped, and is stopped when the photo changes.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React from 'react';
import { ScanResult } from '../../src/features/expenses/ScanResult';
import { useBillTotal } from '../../src/features/expenses/useBillTotal';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockCopies = new Map<string, { tiles: jest.Mock; cleanup: jest.Mock }>();
const mockReads = new Map<string, (lines: string[]) => void>();
const mockCalls: string[] = [];
let mockAnswers: Record<string, string[] | 'wait'> = {};
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: jest.fn(async (picked: string) => {
    const copy = { tiles: jest.fn(async () => [`${picked}#t0`, `${picked}#t1`]), cleanup: jest.fn() };
    mockCopies.set(picked, copy);
    return { uri: `${picked}#copy`, tiles: copy.tiles, cleanup: copy.cleanup };
  }),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: {
    recognizeLines: (u: string) => {
      mockCalls.push(u);
      const a = mockAnswers[u];
      return a === 'wait' ? new Promise<string[]>((r) => mockReads.set(u, r)) : Promise.resolve(a ?? ['noise']);
    },
  },
}));

function Harness({ uri }: { uri: string }) {
  const bill = useBillTotal(uri, 'USD', true);
  return bill ? <ScanResult check={bill} currency="USD" onChoose={() => undefined} /> : null;
}

beforeEach(() => {
  mockCopies.clear();
  mockReads.clear();
  mockCalls.length = 0;
  mockAnswers = {};
});

test('shows which part of the bill it is reading, and Stop reading ends the scan', async () => {
  mockAnswers = { 'a#t0': 'wait' };
  await render(<Harness uri="a" />);
  expect(await screen.findByText('Reading the bill… part 1 of 2')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('scan-cancel'));
  expect(await screen.findByText('Stopped reading. You can still type the total and keep the photo.')).toBeTruthy();
  expect(screen.getByTestId('scan-attach')).toBeTruthy();
  await act(async () => { mockReads.get('a#t0')!(['Total 9.00']); });
  await waitFor(() => expect(mockCopies.get('a')!.cleanup).toHaveBeenCalledTimes(1));
  expect(mockCalls).not.toContain('a#t1');
  // The late band never turns into a total.
  expect(screen.queryByText(/Bill total/)).toBeNull();
});

test('picking another photo stops the earlier scan before it reads any band', async () => {
  mockAnswers = { 'a#copy': 'wait', 'b#copy': ['Total 9.00'] };
  const view = await render(<Harness uri="a" />);
  await waitFor(() => expect(mockCalls).toContain('a#copy'));
  await view.rerender(<Harness uri="b" />);
  expect(await screen.findByText(/Bill total: .*9\.00/)).toBeTruthy();
  await act(async () => { mockReads.get('a#copy')!(['noise']); });
  await waitFor(() => expect(mockCopies.get('a')!.cleanup).toHaveBeenCalledTimes(1));
  expect(mockCopies.get('a')!.tiles).not.toHaveBeenCalled();
});
