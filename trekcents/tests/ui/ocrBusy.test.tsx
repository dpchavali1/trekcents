// A read refused because earlier reads are still finishing (OCR BUSY) says so, instead of "nothing found".
import { fireEvent, render, screen } from '@testing-library/react-native';
import React from 'react';
import * as ocrJob from '../../src/data/ocrJob';
import { ItemizePanel } from '../../src/features/expenses/ItemizePanel';
import { emptyItemDraft } from '../../src/features/expenses/itemizeForm';
import { ScanResult } from '../../src/features/expenses/ScanResult';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../src/share/ocrNative', () => ({ nativeTextRecognizer: { recognizeLines: async () => [] } }));

const BUSY = 'Another read is still finishing. Try again in a moment.';

afterEach(() => jest.restoreAllMocks());

it('Scan bill: a busy read asks to try again, not that no total was found', async () => {
  await render(<ScanResult check={{ checking: false, minor: null, guessed: false, busy: true, onKeep: () => undefined }} currency="USD" onChoose={() => undefined} />);
  expect(screen.getByText(BUSY)).toBeTruthy();
  expect(screen.queryByText(/Couldn't find a total/)).toBeNull();
});

it('Itemize: a busy read asks to try again, and trying again reads', async () => {
  const run = jest.spyOn(ocrJob, 'runOcrJob').mockResolvedValueOnce({ ok: false, reason: 'BUSY', stats: { durationMs: 5, usedBands: false, engine: 'MLKIT' as const } });
  await render(<ItemizePanel draft={emptyItemDraft()} onChange={() => undefined} result={{ ok: false } as never} people={[]} code="USD" receiptUri="photo" />);
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  expect(await screen.findByText(BUSY)).toBeTruthy();
  expect(screen.queryByText('No item lines found on the photo. Add them by hand.')).toBeNull();
  run.mockResolvedValueOnce({ ok: false, reason: 'EMPTY', stats: { durationMs: 5, usedBands: false, engine: 'MLKIT' as const } });
  await fireEvent.press(screen.getByTestId('itemize-scan'));
  expect(await screen.findByText('No item lines found on the photo. Add them by hand.')).toBeTruthy();
  expect(screen.queryByText(BUSY)).toBeNull();
  expect(run).toHaveBeenCalledTimes(2);
});
