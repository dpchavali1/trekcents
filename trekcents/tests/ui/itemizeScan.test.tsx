// "Read items from the receipt photo": the shared OCR job (OCR copy, band fallback), progress, Stop reading,
// and stopping when the panel closes.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import React, { useState } from 'react';
import { ItemizePanel } from '../../src/features/expenses/ItemizePanel';
import { emptyItemDraft, type ItemDraft } from '../../src/features/expenses/itemizeForm';
import { resetOcrGateForTests } from '../../src/share/ocr';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockCleanup = jest.fn();
const mockReads = new Map<string, (lines: string[]) => void>();
const mockCalls: string[] = [];
let mockAnswers: Record<string, string[] | 'wait'> = {};
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: jest.fn(async (picked: string) => ({
    uri: `${picked}#copy`,
    tiles: async () => [`${picked}#t0`, `${picked}#t1`],
    cleanup: mockCleanup,
  })),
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

const receipt = ['Pizza                 18.00', 'Pasta                 16.00', 'Subtotal              34.00', 'TOTAL                 34.00'];

let latest: ItemDraft | null = null;
function Harness({ uri = 'photo' }: { uri?: string }) {
  const [draft, setDraft] = useState(emptyItemDraft());
  const onChange = (d: ItemDraft) => {
    latest = d;
    setDraft(d);
  };
  return <ItemizePanel draft={draft} onChange={onChange}result={{ ok: false } as never} people={[]} code="USD" receiptUri={uri} />;
}

beforeEach(() => {
  resetOcrGateForTests();
  mockCleanup.mockClear();
  mockReads.clear();
  mockCalls.length = 0;
  mockAnswers = {};
  latest = null;
});

it('reads the OCR copy and falls back to bands when the whole read has no items', async () => {
  mockAnswers = { 'photo#copy': ['blurry'], 'photo#t0': ['blurry'], 'photo#t1': receipt };
  await render(<Harness />);
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  await waitFor(() => expect(latest?.items.map((r) => r.name)).toEqual(['Pizza', 'Pasta']));
  expect(mockCalls).toEqual(['photo#copy', 'photo#t0', 'photo#t1']);
  expect(mockCleanup).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('itemize-cancel')).toBeNull();
});

it('shows the part being read and stops when asked', async () => {
  mockAnswers = { 'photo#copy': ['blurry'], 'photo#t0': 'wait' };
  await render(<Harness />);
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  await waitFor(() => expect(screen.getByText('Reading the bill… part 1 of 2')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('itemize-cancel'));
  expect(screen.getByText('Stopped reading. You can enter the details manually.')).toBeTruthy();
  await act(async () => mockReads.get('photo#t0')!(receipt));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledTimes(1));
  // The band that finished after Stop is not used, and no further band starts.
  expect(mockCalls).toEqual(['photo#copy', 'photo#t0']);
  expect(latest).toBeNull(); // the draft was never changed
});

it('stops the read when the panel closes', async () => {
  mockAnswers = { 'photo#copy': 'wait' };
  const { unmount } = await render(<Harness />);
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  await waitFor(() => expect(mockCalls).toEqual(['photo#copy']));
  await unmount();
  await act(async () => mockReads.get('photo#copy')!(['blurry']));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledTimes(1));
  expect(mockCalls).toEqual(['photo#copy']);
});

it('says so when no item lines are found', async () => {
  await render(<Harness />);
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  await waitFor(() => expect(screen.getByText('No item lines found on the photo. Add them by hand.')).toBeTruthy());
});
