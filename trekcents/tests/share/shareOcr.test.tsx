import { makeApp } from '../ui/testApp';
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ShareImportScreen } from '../../src/features/sharing/ShareImportScreen';
import { prepareReceipt } from '../../src/data/receiptFiles';
import * as ocrJob from '../../src/data/ocrJob';

const mockPayloads = jest.fn();
const mockRecognize = jest.fn();
jest.mock('expo-sharing', () => ({
  useIncomingShare: () => ({ sharedPayloads: mockPayloads() }),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = 1000;
    open() {
      return { readBytesSync: () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), close() {} };
    }
  },
  Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } },
}));
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: jest.fn(async () => ({ uri: 'file:///cache/ocr-copy.jpg', tiles: async () => [], cleanup: () => undefined })),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: { recognizeLines: (uri: string) => mockRecognize(uri) },
}));

const CITI = ['Citi Double Cash Card - 4197', '$31.44', 'Royal Tea One', 'Pending', 'Purchased on Oct 11, 2026 08:00 PM ET'];
let warn: jest.SpyInstance;
beforeEach(async () => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  mockRecognize.mockReset();
  (prepareReceipt as jest.Mock).mockClear();
  (prepareReceipt as jest.Mock).mockResolvedValue({ receiptId: 'r1', localUri: 'file:///doc/receipts/r1.jpg', sha256: 'x', byteSize: 10 });
  mockPayloads.mockReturnValue([{ value: 'file:///cache/shot.png', shareType: 'image', mimeType: 'image/png' }]);
});

test('OCR runs on its own copy, pre-fills the form, and bare $ needs a currency confirm', async () => {
  mockRecognize.mockResolvedValue(CITI);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('We assumed US dollars ($). Check the currency before adding.')).toBeTruthy();
  expect(mockRecognize).toHaveBeenCalledWith('file:///cache/ocr-copy.jpg');
  expect(screen.getByText('Royal Tea One')).toBeTruthy();
  // Read without storing: the bill image is only prepared for attaching when the user keeps it.
  expect(prepareReceipt).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByTestId('share-review'));
  expect(await screen.findByText('We assumed US dollars ($). Check the currency before adding.')).toBeTruthy();
  expect(screen.getByTestId('entry-save').props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByTestId('entry-confirm-currency'));
  expect(screen.getByTestId('entry-save').props.accessibilityState.disabled).toBe(false);
  // Diagnostics carry no content.
  const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
  expect(logged).toMatch(/share_ocr_success/);
  expect(logged).not.toMatch(/ROYAL|31\.44|4197/);
});

test('OCR failure falls back to the manual form with a notice', async () => {
  mockRecognize.mockRejectedValue(new Error('boom 4197'));
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText("We couldn't read details from this image. You can enter them manually.")).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBe(false));
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).not.toMatch(/boom|4197/);
});

test('a read refused while earlier reads finish (BUSY) says so, and reports OCR_BUSY', async () => {
  const run = jest.spyOn(ocrJob, 'runOcrJob').mockResolvedValueOnce({ ok: false, reason: 'BUSY', stats: { durationMs: 5, usedBands: false, engine: 'MLKIT' as const } });
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText("Another read is still finishing, so this image wasn't read. You can enter the details manually.")).toBeTruthy();
  expect(screen.queryByText("We couldn't read details from this image. You can enter them manually.")).toBeNull();
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/OCR_BUSY/);
  run.mockRestore();
});

test('leaving mid-read: the OCR copy is removed once, only after the native read finishes, and nothing updates', async () => {
  const { prepareOcrImage } = jest.requireMock('../../src/data/ocrImage') as { prepareOcrImage: jest.Mock };
  const cleanup = jest.fn();
  warn.mockClear();
  prepareOcrImage.mockResolvedValueOnce({ uri: 'file:///cache/ocr-copy.jpg', tiles: async () => [], cleanup });
  let release: (v: string[]) => void = () => undefined;
  mockRecognize.mockReturnValue(new Promise<string[]>((r) => { release = r; }));
  const h = await makeApp();
  const view = await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await waitFor(() => expect(mockRecognize).toHaveBeenCalled());
  await view.unmount();
  expect(cleanup).not.toHaveBeenCalled(); // the read is still using the file
  await act(async () => { release(CITI); });
  await waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).not.toMatch(/share_ocr_success/); // stale result is not reported
});

test('the attach toggle is OFF by default and OCR still reads; stored receipt is never prepared', async () => {
  mockRecognize.mockResolvedValue(CITI);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByText('Royal Tea One');
  expect(screen.queryByTestId('share-attach')).toBeNull();
  expect(prepareReceipt).not.toHaveBeenCalled();
});

test('a long read shows which part it is on, and Stop reading ends it without reporting an OCR failure', async () => {
  const { prepareOcrImage } = jest.requireMock('../../src/data/ocrImage') as { prepareOcrImage: jest.Mock };
  const cleanup = jest.fn();
  prepareOcrImage.mockResolvedValueOnce({ uri: 'file:///cache/ocr-copy.jpg', tiles: async () => ['t0', 't1'], cleanup });
  let release: (v: string[]) => void = () => undefined;
  mockRecognize.mockImplementation((uri: string) => (uri === 't0' ? new Promise<string[]>((r) => { release = r; }) : Promise.resolve(['noise'])));
  warn.mockClear();
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('Reading image… part 1 of 2')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('share-ocr-cancel'));
  expect(await screen.findByText('Stopped reading. You can enter the details manually.')).toBeTruthy();
  expect(screen.queryByText("We couldn't read details from this image. You can enter them manually.")).toBeNull();
  expect(screen.queryByTestId('share-ocr-cancel')).toBeNull();
  await act(async () => { release(['Total 9.00']); });
  await waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
  expect(mockRecognize).not.toHaveBeenCalledWith('t1');
  const logged = warn.mock.calls.map((c) => c.join(' ')).join('\n');
  expect(logged).not.toMatch(/share_ocr_failed|share_ocr_empty|share_ocr_success/);
  // Counted as a cancel, with the job dimensions.
  expect(logged).toMatch(/share_ocr_cancelled .*"failureCode":"OCR_CANCELLED".*"usedBands":"YES"/);
});

test('leaving mid-read stops the job: no band is read after the screen is gone', async () => {
  const { prepareOcrImage } = jest.requireMock('../../src/data/ocrImage') as { prepareOcrImage: jest.Mock };
  const cleanup = jest.fn();
  const tiles = jest.fn(async () => ['t0']);
  prepareOcrImage.mockResolvedValueOnce({ uri: 'file:///cache/ocr-copy.jpg', tiles, cleanup });
  let release: (v: string[]) => void = () => undefined;
  mockRecognize.mockReturnValue(new Promise<string[]>((r) => { release = r; }));
  const h = await makeApp();
  const view = await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await waitFor(() => expect(mockRecognize).toHaveBeenCalled());
  await view.unmount();
  await act(async () => { release(['noise']); });
  await waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
  expect(tiles).not.toHaveBeenCalled();
  expect(mockRecognize).toHaveBeenCalledTimes(1);
});

test('a bill total that does not add up shows as a possible amount, with its sum as a chip', async () => {
  // "Total INR 11.00" is a misread 110.00. With no tiles the band re-read has nothing to add.
  mockRecognize.mockResolvedValue(['CAFE ROMA', 'Thank you', 'Subtotal INR 100.00', 'Tax 10.00', 'Total INR 11.00']);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('Possible amount: INR 11.00. No total that adds up was found, so check it against the bill.')).toBeTruthy();
  expect(screen.queryByText('Using the receipt total. Line items are not split.')).toBeNull();
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/finalTotal[^\n]*GUESSED/);
  await fireEvent.press(screen.getByText('INR 110.00'));
  // The user's pick is no longer a guess.
  expect(screen.queryByTestId('share-possible-amount')).toBeNull();
  // The heading shows the pick, and the read total stays a chip to switch back to.
  expect(screen.getAllByText('INR 110.00').length).toBeGreaterThan(0);
  expect(screen.getByText('INR 11.00')).toBeTruthy();
});
