// Scan bill and OCR job telemetry: one content-free scan_ocr_* event per job, with duration, engine, bands and
// what kind of total was found. Never text, amounts or paths.
import { act, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { ocrJobDims, reportShareEvent } from '../../src/data/diagnostics';
import { useBillTotal } from '../../src/features/expenses/useBillTotal';
import { resetOcrGateForTests } from '../../src/share/ocr';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockReads = new Map<string, (lines: string[]) => void>();
let mockAnswers: Record<string, string[] | 'wait'> = {};
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: async (picked: string) => ({ uri: `${picked}#copy`, tiles: async () => [], cleanup: () => undefined }),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: {
    recognizeLines: (u: string) => {
      const a = mockAnswers[u];
      return a === 'wait' ? new Promise<string[]>((r) => mockReads.set(u, r)) : Promise.resolve(a ?? []);
    },
  },
}));

let warn: jest.SpyInstance;
const events = () =>
  warn.mock.calls.filter((c) => String(c[1]).startsWith('scan_')).map((c) => ({ event: c[1] as string, ...JSON.parse(c[2] as string) }));

function Harness({ uri }: { uri: string }) {
  useBillTotal(uri, 'USD', true);
  return null;
}

beforeEach(() => {
  resetOcrGateForTests();
  mockReads.clear();
  mockAnswers = {};
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

it('a bill whose total adds up reports success with PRINTED and the job dimensions, and no content', async () => {
  mockAnswers = { 'bill#copy': ['Burger 12.00', 'Fries 4.00', 'Total 16.00'] };
  await render(<Harness uri="bill" />);
  await waitFor(() => expect(events().map((e) => e.event)).toEqual(['scan_ocr_started', 'scan_ocr_success']));
  expect(events()[1]).toMatchObject({ sourceKind: 'IMAGE', finalTotal: 'PRINTED', durationBucket: 'LT_2S', usedBands: 'NO' });
  expect(['MLKIT', 'VISION']).toContain(events()[1].engine);
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).not.toMatch(/16\.00|Burger|bill#copy/);
});

it('a bill with no amount reports empty with NONE', async () => {
  mockAnswers = { 'bill#copy': ['Thank you'] };
  await render(<Harness uri="bill" />);
  await waitFor(() => expect(events().at(-1)).toMatchObject({ event: 'scan_ocr_empty', finalTotal: 'NONE' }));
});

it('a read stopped by a new photo reports cancelled, not failed', async () => {
  mockAnswers = { 'a#copy': 'wait', 'b#copy': ['Total 5.00'] };
  const view = await render(<Harness uri="a" />);
  await waitFor(() => expect(mockReads.has('a#copy')).toBe(true));
  await view.rerender(<Harness uri="b" />);
  await act(async () => mockReads.get('a#copy')!(['Total 9.00']));
  await waitFor(() => expect(events().map((e) => e.event)).toContain('scan_ocr_cancelled'));
  expect(events().find((e) => e.event === 'scan_ocr_cancelled')).toMatchObject({ failureCode: 'OCR_CANCELLED' });
  expect(events().map((e) => e.event)).not.toContain('scan_ocr_failed');
});

describe('ocrJobDims', () => {
  const s = (durationMs: number) => ({ durationMs, usedBands: true, engine: 'MLKIT' as const });
  it.each([[1_999, 'LT_2S'], [2_000, '2_5S'], [9_999, '5_10S'], [10_000, '10_30S'], [30_000, 'DEADLINE']])('%dms is %s', (ms, bucket) => {
    expect(ocrJobDims(s(ms), false, 30_000)).toEqual({ durationBucket: bucket, engine: 'MLKIT', usedBands: 'YES' });
  });
  it('a timed-out job is DEADLINE however long it took', () => {
    expect(ocrJobDims(s(500), true, 30_000).durationBucket).toBe('DEADLINE');
  });
  it('the new dimensions pass the token filter', () => {
    reportShareEvent('scan_added_expense', { amountEdited: 'NO', finalTotal: 'GUESSED' });
    expect(JSON.parse(warn.mock.calls.at(-1)![2])).toMatchObject({ amountEdited: 'NO', finalTotal: 'GUESSED' });
  });
});
