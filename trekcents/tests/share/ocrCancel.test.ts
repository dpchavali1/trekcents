import { recognizeImageText, recognizeWithFallback, resetOcrGateForTests, type OcrProgress, type TextRecognizer } from '../../src/share/ocr';

afterEach(() => resetOcrGateForTests());

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reads resolve only when the test releases them; every start is logged. */
function controlled() {
  const calls: string[] = [];
  const release = new Map<string, (lines: string[]) => void>();
  const rec: TextRecognizer = {
    recognizeLines: (u) => {
      calls.push(u);
      return new Promise((resolve) => release.set(u, resolve));
    },
  };
  return { rec, calls, release };
}

describe('recognizeWithFallback: cancel', () => {
  it('an already-aborted job starts no read and prepares no bands', async () => {
    const { rec, calls } = controlled();
    const loadTiles = jest.fn(async () => ['t0']);
    const ac = new AbortController();
    ac.abort();
    expect(await recognizeWithFallback(rec, 'w', { signal: ac.signal, loadTiles })).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(calls).toEqual([]);
    expect(loadTiles).not.toHaveBeenCalled();
  });

  it('aborting during the whole-image read reads no bands, and resolves only after that read settles', async () => {
    const { rec, calls, release } = controlled();
    const loadTiles = jest.fn(async () => ['t0', 't1']);
    const ac = new AbortController();
    let resolved = false;
    const job = recognizeWithFallback(rec, 'w', { signal: ac.signal, loadTiles, timeoutMs: 5_000, settleWaitMs: 1_000 }).then((r) => {
      resolved = true;
      return r;
    });
    await delay(5);
    ac.abort();
    await delay(20);
    expect(resolved).toBe(false); // the caller must not delete the image under the running read
    release.get('w')!(['Total 9.00']);
    expect(await job).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(calls).toEqual(['w']);
    expect(loadTiles).not.toHaveBeenCalled();
  });

  it('a read that never returns after the abort is waited on only up to the settle bound', async () => {
    const { rec } = controlled();
    const ac = new AbortController();
    const started = Date.now();
    const job = recognizeWithFallback(rec, 'w', { signal: ac.signal, timeoutMs: 5_000, settleWaitMs: 30 });
    await delay(5);
    ac.abort();
    expect(await job).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('aborting during a band starts no further band', async () => {
    const { rec, calls, release } = controlled();
    const ac = new AbortController();
    const job = recognizeWithFallback(rec, 'w', { signal: ac.signal, accept: (t) => /Total/.test(t), timeoutMs: 5_000, settleWaitMs: 50, loadTiles: async () => ['t0', 't1', 't2'] });
    await delay(5);
    release.get('w')!(['noise']);
    await delay(5);
    expect(calls).toEqual(['w', 't0']);
    ac.abort();
    release.get('t0')!(['Total 9.00']);
    expect(await job).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(calls).toEqual(['w', 't0']);
  });

  it('aborting while bands are being prepared reads none of them', async () => {
    const { rec, calls, release } = controlled();
    const ac = new AbortController();
    let made: (u: string[]) => void = () => undefined;
    const job = recognizeWithFallback(rec, 'w', { signal: ac.signal, timeoutMs: 5_000, accept: () => false, loadTiles: () => new Promise((r) => { made = r; }) });
    await delay(5);
    release.get('w')!(['noise']);
    await delay(5);
    ac.abort();
    made(['t0']);
    expect(await job).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(calls).toEqual(['w']);
  });

  it('a job aborted while waiting for another job\'s read never starts its own', async () => {
    const { rec, calls, release } = controlled();
    const first = recognizeImageText(rec, 'a', 5_000);
    const ac = new AbortController();
    const second = recognizeWithFallback(rec, 'b', { signal: ac.signal, timeoutMs: 5_000 });
    await delay(5);
    ac.abort();
    expect(await second).toEqual({ ok: false, reason: 'CANCELLED' });
    release.get('a')!(['Total 1.00']);
    expect(await first).toMatchObject({ ok: true });
    expect(calls).toEqual(['a']);
    // The gate is free again.
    expect(await recognizeImageText({ recognizeLines: async () => ['ok'] }, 'c', 500)).toMatchObject({ ok: true });
  });
});

describe('recognizeImageText: abort right after the call', () => {
  it('a free turn does not let the native read start once the signal is aborted', async () => {
    const calls: string[] = [];
    const rec: TextRecognizer = { recognizeLines: (u) => (calls.push(u), Promise.resolve(['Total 9.00'])) };
    const ac = new AbortController();
    const pending = recognizeImageText(rec, 'w', 1000, undefined, undefined, ac.signal);
    ac.abort(); // before the call's first await resumes
    expect(await pending).toEqual({ ok: false, reason: 'CANCELLED' });
    expect(calls).toEqual([]);
  });
});

describe('recognizeWithFallback: progress', () => {
  it('reports the whole-image read, then each band as i of n', async () => {
    const seen: OcrProgress[] = [];
    const rec: TextRecognizer = { recognizeLines: async (u) => (u === 'w' ? ['noise'] : [`line ${u}`]) };
    await recognizeWithFallback(rec, 'w', { accept: () => false, onProgress: (p) => seen.push(p), loadTiles: async () => ['t0', 't1', 't2'] });
    expect(seen).toEqual([
      { phase: 'whole' },
      { phase: 'band', index: 1, count: 3 },
      { phase: 'band', index: 2, count: 3 },
      { phase: 'band', index: 3, count: 3 },
    ]);
  });

  it('reports only the whole-image read when it is accepted', async () => {
    const seen: OcrProgress[] = [];
    await recognizeWithFallback({ recognizeLines: async () => ['Total 1.00'] }, 'w', { onProgress: (p) => seen.push(p), loadTiles: async () => ['t0'] });
    expect(seen).toEqual([{ phase: 'whole' }]);
  });
});
