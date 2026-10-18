import { recognizeWithFallback, type TextRecognizer } from '../../src/share/ocr';
import { mergeTileLines, planTiles } from '../../src/share/ocrTiles';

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
