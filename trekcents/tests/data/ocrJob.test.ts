// runOcrJob owns the OCR copy: it reads the copy (falling back to its bands), and always deletes it.
import { Platform } from 'react-native';
import { runOcrJob } from '../../src/data/ocrJob';
import { prepareOcrImage } from '../../src/data/ocrImage';
import { resetOcrGateForTests } from '../../src/share/ocr';

const mockCleanup = jest.fn();
const mockTiles = jest.fn(async () => ['img#t0', 'img#t1']);
let mockAnswers: Record<string, string[] | Error> = {};
const mockCalls: string[] = [];
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: jest.fn(async (picked: string) => ({ uri: `${picked}#copy`, tiles: mockTiles, cleanup: mockCleanup })),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: {
    recognizeLines: (u: string) => {
      mockCalls.push(u);
      const a = mockAnswers[u];
      return a instanceof Error ? Promise.reject(a) : Promise.resolve(a ?? []);
    },
  },
}));

beforeEach(() => {
  resetOcrGateForTests();
  mockCleanup.mockClear();
  mockTiles.mockClear();
  mockCalls.length = 0;
  mockAnswers = {};
});

it('reads the copy, not the picked image, and deletes the copy', async () => {
  mockAnswers = { 'img#copy': ['Total 12.00'] };
  const r = await runOcrJob('img', 'job');
  expect(r).toMatchObject({ ok: true, text: 'Total 12.00' });
  expect(mockCalls).toEqual(['img#copy']);
  expect(r.stats).toMatchObject({ usedBands: false, engine: Platform.OS === 'ios' ? 'VISION' : 'MLKIT' });
  expect(r.stats.durationMs).toBeGreaterThanOrEqual(0);
  expect(prepareOcrImage).toHaveBeenCalledWith('img', 'job');
  expect(mockCleanup).toHaveBeenCalledTimes(1);
});

it('re-reads in bands when the whole read is rejected, and reports progress', async () => {
  mockAnswers = { 'img#copy': ['noise'], 'img#t1': ['Total 9.50'] };
  const progress: unknown[] = [];
  const r = await runOcrJob('img', 'job', { accept: (t) => /Total/.test(t), onProgress: (p) => progress.push(p) });
  expect(r).toMatchObject({ ok: true, text: 'Total 9.50' });
  expect(mockCalls).toEqual(['img#copy', 'img#t0', 'img#t1']);
  expect(progress[0]).toEqual({ phase: 'whole' });
  expect(r.stats.usedBands).toBe(true);
  expect(mockCleanup).toHaveBeenCalledTimes(1);
});

it('is CANCELLED without reading when aborted while the copy is made', async () => {
  const ac = new AbortController();
  (prepareOcrImage as jest.Mock).mockImplementationOnce(async (picked: string) => {
    ac.abort();
    return { uri: `${picked}#copy`, tiles: mockTiles, cleanup: mockCleanup };
  });
  const r = await runOcrJob('img', 'job', { signal: ac.signal });
  expect(r).toMatchObject({ ok: false, reason: 'CANCELLED' });
  expect(mockCalls).toEqual([]);
  expect(mockCleanup).toHaveBeenCalledTimes(1);
});

it('resolves ERROR when the copy cannot be made', async () => {
  (prepareOcrImage as jest.Mock).mockRejectedValueOnce(new Error('decode failed'));
  await expect(runOcrJob('img', 'job')).resolves.toMatchObject({ ok: false, reason: 'ERROR' });
  expect(mockCalls).toEqual([]);
  expect(mockCleanup).not.toHaveBeenCalled();
});
