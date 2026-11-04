import { recognizeWithFallback, resetOcrGateForTests, type TextRecognizer } from '../../src/share/ocr';
import { mergeTileLines, planTiles } from '../../src/share/ocrTiles';

afterEach(() => resetOcrGateForTests());

describe('planTiles', () => {
  it('does not tile ordinary screenshots', () => {
    expect(planTiles(1080, 2340)).toEqual([]);
    expect(planTiles(0, 100)).toEqual([]);
  });
  it('covers a tall screenshot with overlapping bands, ending at the bottom', () => {
    const t = planTiles(1080, 5534);
    expect(t.length).toBeGreaterThan(1);
    expect(t[0].originY).toBe(0);
    const last = t[t.length - 1];
    expect(last.originY + last.height).toBe(5534);
    for (let i = 1; i < t.length; i++) expect(t[i].originY).toBeLessThan(t[i - 1].originY + t[i - 1].height);
    for (const r of t) expect(r.originY + r.height).toBeLessThanOrEqual(5534);
  });
  it('is bounded', () => {
    expect(planTiles(100, 100_000).length).toBeLessThanOrEqual(8);
  });
  it.each([[1080, 5534], [1080, 15_000], [1080, 16_000], [500, 10_000], [100, 100_000]])(
    'leaves no uncovered rows for %ix%i',
    (w, h) => {
      const t = planTiles(w, h);
      expect(t.length).toBeLessThanOrEqual(8);
      let covered = 0;
      for (const r of t) {
        expect(r.originY).toBeLessThanOrEqual(covered);
        covered = Math.max(covered, r.originY + r.height);
      }
      expect(covered).toBe(h);
    },
  );
});

describe('mergeTileLines', () => {
  it('drops lines repeated in the overlap but keeps genuine repeats', () => {
    expect(mergeTileLines([['a', '₹10', '₹10'], ['₹10', '₹10', 'b']])).toEqual(['a', '₹10', '₹10', 'b']);
    expect(mergeTileLines([['a', 'b'], ['c', 'd']])).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('recognizeWithFallback', () => {
  const byUri = (map: Record<string, string[] | 'hang'>): TextRecognizer => ({
    recognizeLines: (u) => (map[u] === 'hang' ? new Promise(() => undefined) : Promise.resolve(map[u] as string[])),
  });
  it('returns the whole-image read when it is accepted, without tiling', async () => {
    const loadTiles = jest.fn();
    const r = await recognizeWithFallback(byUri({ w: ['Total', '10.00'] }), 'w', { loadTiles });
    expect(r).toMatchObject({ ok: true, text: 'Total\n10.00' });
    expect(loadTiles).not.toHaveBeenCalled();
  });
  it('falls back to bands after a timeout', async () => {
    const r = await recognizeWithFallback(byUri({ w: 'hang', t0: ['Uber', 'x'], t1: ['x', 'Total 9.00'] }), 'w', {
      timeoutMs: 20,
      loadTiles: async () => ['t0', 't1'],
    });
    expect(r).toMatchObject({ ok: true, text: 'Uber\nx\nTotal 9.00' });
  });
  it('falls back when the whole read is rejected, and keeps it if bands are no better', async () => {
    const accept = (t: string) => /Total/.test(t);
    const better = await recognizeWithFallback(byUri({ w: ['noise'], t0: ['Total 5.00'] }), 'w', { accept, loadTiles: async () => ['t0'] });
    expect(better).toMatchObject({ ok: true, text: 'Total 5.00' });
    const same = await recognizeWithFallback(byUri({ w: ['noise'], t0: ['more noise'] }), 'w', { accept, loadTiles: async () => ['t0'] });
    expect(same).toMatchObject({ ok: true, text: 'noise' });
  });
  it('does not tile when the recognizer is unavailable', async () => {
    const loadTiles = jest.fn();
    expect(await recognizeWithFallback(null, 'w', { loadTiles })).toEqual({ ok: false, reason: 'UNAVAILABLE' });
    expect(loadTiles).not.toHaveBeenCalled();
  });
});

describe('recognizeWithFallback: timed-out native reads', () => {
  // A native read that ignores the timeout and finishes at `at` ms; every start/end is logged.
  const slowWhole = (log: string[], at: number, outcome: 'ok' | 'fail' = 'ok'): TextRecognizer => ({
    recognizeLines: (u) => {
      log.push(`start:${u}`);
      if (u !== 'w') return Promise.resolve(['Total 9.00']);
      return new Promise((resolve, reject) => setTimeout(() => {
        log.push('end:w');
        if (outcome === 'ok') resolve(['late text']); else reject(new Error('late failure'));
      }, at));
    },
  });

  it('starts a band only after the timed-out read has finished (bounded concurrency)', async () => {
    const log: string[] = [];
    const r = await recognizeWithFallback(slowWhole(log, 40), 'w', { timeoutMs: 20, settleWaitMs: 500, loadTiles: async () => ['t0'] });
    expect(r).toMatchObject({ ok: true, text: 'Total 9.00' });
    expect(log.indexOf('end:w')).toBeLessThan(log.indexOf('start:t0'));
  });

  it('does not resolve (so the caller cannot delete the files) while a timed-out read is still running', async () => {
    const log: string[] = [];
    await recognizeWithFallback(slowWhole(log, 40), 'w', { timeoutMs: 20, settleWaitMs: 500, accept: () => false, loadTiles: async () => [] });
    expect(log).toContain('end:w');
  });

  it('a late rejection after the timeout is swallowed and the late text is never used', async () => {
    const log: string[] = [];
    const r = await recognizeWithFallback(slowWhole(log, 40, 'fail'), 'w', { timeoutMs: 20, settleWaitMs: 500, loadTiles: async () => ['t0'] });
    expect(r).toMatchObject({ ok: true, text: 'Total 9.00' });
  });

  it('gives up waiting after the bound when a native read never returns', async () => {
    const started = Date.now();
    const r = await recognizeWithFallback(byHang(), 'w', { timeoutMs: 20, settleWaitMs: 30, loadTiles: async () => ['t0'] });
    expect(r).toMatchObject({ ok: true, text: 'Total 9.00' });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

function byHang(): TextRecognizer {
  return { recognizeLines: (u) => (u === 'w' ? new Promise(() => undefined) : Promise.resolve(['Total 9.00'])) };
}

describe('recognizeWithFallback: overall job deadline', () => {
  const hanging = (calls: string[]): TextRecognizer => ({
    recognizeLines: (u) => (calls.push(u), new Promise(() => undefined)),
  });
  const tiles = Array.from({ length: 8 }, (_, i) => `t${i}`);

  it('stops starting bands once the job budget is spent', async () => {
    const calls: string[] = [];
    const started = Date.now();
    const r = await recognizeWithFallback(hanging(calls), 'w', { timeoutMs: 40, settleWaitMs: 5, deadlineMs: 120, loadTiles: async () => tiles });
    expect(r).toMatchObject({ ok: false, reason: 'TIMEOUT' });
    expect(calls.length).toBeLessThan(1 + tiles.length);
    expect(Date.now() - started).toBeLessThan(400);
  });

  it('bounds band preparation by the remaining budget', async () => {
    const started = Date.now();
    const r = await recognizeWithFallback(hanging([]), 'w', { timeoutMs: 20, settleWaitMs: 5, deadlineMs: 80, loadTiles: () => new Promise(() => undefined) });
    expect(r).toMatchObject({ ok: false, reason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(300);
  });

  it('the final wait for stale reads stays inside the deadline', async () => {
    const started = Date.now();
    // A long settle wait used to run in full after the deadline (~160 ms here).
    const r = await recognizeWithFallback(hanging([]), 'w', { timeoutMs: 60, settleWaitMs: 400, deadlineMs: 60, loadTiles: () => new Promise(() => undefined) });
    expect(r).toMatchObject({ ok: false, reason: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(150);
  });

  it('keeps the bands read before the deadline', async () => {
    const rec: TextRecognizer = {
      recognizeLines: (u) => (u === 't0' ? Promise.resolve(['Total 9.00']) : new Promise(() => undefined)),
    };
    const r = await recognizeWithFallback(rec, 'w', { timeoutMs: 30, settleWaitMs: 5, deadlineMs: 100, loadTiles: async () => tiles });
    expect(r).toMatchObject({ ok: true, text: 'Total 9.00' });
  });
});
