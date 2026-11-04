import { MAX_ABANDONED_READS, recognizeImageText, recognizeWithFallback, resetOcrGateForTests, type TextRecognizer } from '../../src/share/ocr';

afterEach(() => resetOcrGateForTests());

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('native read gate', () => {
  it('runs at most one native read at a time across jobs', async () => {
    let active = 0;
    let peak = 0;
    const rec: TextRecognizer = {
      recognizeLines: async (u) => {
        peak = Math.max(peak, ++active);
        await delay(15);
        active--;
        return [`Total ${u}`];
      },
    };
    const results = await Promise.all(['a', 'b', 'c'].map((u) => recognizeImageText(rec, u, 500)));
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    expect(peak).toBe(1);
  });

  it('a waiting job gives up at its own timeout without starting a native read', async () => {
    const calls: string[] = [];
    const rec: TextRecognizer = {
      recognizeLines: async (u) => {
        calls.push(u);
        await delay(80);
        return ['Total 1.00'];
      },
    };
    const first = recognizeImageText(rec, 'a', 500);
    const second = await recognizeImageText(rec, 'b', 20);
    expect(second).toEqual({ ok: false, reason: 'TIMEOUT' });
    expect(await first).toMatchObject({ ok: true });
    expect(calls).toEqual(['a']);
  });

  it('a timed-out read frees the gate for the next job', async () => {
    const rec: TextRecognizer = {
      recognizeLines: (u) => (u === 'hang' ? new Promise(() => undefined) : Promise.resolve(['Total 2.00'])),
    };
    const hung = recognizeImageText(rec, 'hang', 20);
    const next = await recognizeImageText(rec, 'b', 500);
    expect(await hung).toEqual({ ok: false, reason: 'TIMEOUT' });
    expect(next).toMatchObject({ ok: true, text: 'Total 2.00' });
  });

  it('two jobs in parallel never overlap their native reads', async () => {
    let active = 0;
    let peak = 0;
    const rec: TextRecognizer = {
      recognizeLines: async (u) => {
        peak = Math.max(peak, ++active);
        await delay(5);
        active--;
        return u.endsWith('w') ? ['noise'] : ['Total 3.00'];
      },
    };
    const accept = (t: string) => /Total/.test(t);
    const job = (p: string) => recognizeWithFallback(rec, `${p}w`, { accept, timeoutMs: 500, loadTiles: async () => [`${p}t0`, `${p}t1`] });
    const [a, b] = await Promise.all([job('a'), job('b')]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toMatchObject({ ok: true });
    expect(peak).toBe(1);
  });
});

describe('cap on abandoned native reads', () => {
  it('fails fast with BUSY once the cap of timed-out, unsettled reads is reached', async () => {
    const pending: Array<(l: string[]) => void> = [];
    const calls: string[] = [];
    const rec: TextRecognizer = {
      recognizeLines: (u) => {
        calls.push(u);
        return new Promise((resolve) => pending.push(resolve));
      },
    };
    for (let i = 0; i < MAX_ABANDONED_READS; i++) {
      expect(await recognizeImageText(rec, `h${i}`, 10)).toEqual({ ok: false, reason: 'TIMEOUT' });
    }
    const started = Date.now();
    expect(await recognizeImageText(rec, 'next', 1_000)).toEqual({ ok: false, reason: 'BUSY' });
    expect(Date.now() - started).toBeLessThan(50);
    expect(calls).toHaveLength(MAX_ABANDONED_READS);

    // One abandoned read finally settles: it is released and a new read may start.
    pending[0](['late']);
    await delay(0);
    const fine: TextRecognizer = { recognizeLines: async () => ['Total 4.00'] };
    expect(await recognizeImageText(fine, 'next', 500)).toMatchObject({ ok: true, text: 'Total 4.00' });
  });

  it('a late rejection also releases its slot', async () => {
    const pending: Array<(e: Error) => void> = [];
    const rec: TextRecognizer = { recognizeLines: () => new Promise((_, reject) => pending.push(reject)) };
    for (let i = 0; i < MAX_ABANDONED_READS; i++) await recognizeImageText(rec, `h${i}`, 10);
    pending[1](new Error('late'));
    await delay(0);
    expect(await recognizeImageText({ recognizeLines: async () => ['ok'] }, 'next', 500)).toMatchObject({ ok: true });
  });

  it('a BUSY whole-image read does not go on to read bands', async () => {
    const rec: TextRecognizer = { recognizeLines: () => new Promise(() => undefined) };
    for (let i = 0; i < MAX_ABANDONED_READS; i++) await recognizeImageText(rec, `h${i}`, 10);
    const loadTiles = jest.fn(async () => ['t0']);
    const r = await recognizeWithFallback({ recognizeLines: async () => ['Total 5.00'] }, 'w', { loadTiles });
    expect(r).toEqual({ ok: false, reason: 'BUSY' });
    expect(loadTiles).not.toHaveBeenCalled();
  });

  it('stops reading bands once the cap is reached mid-job', async () => {
    const calls: string[] = [];
    const rec: TextRecognizer = { recognizeLines: (u) => (calls.push(u), new Promise(() => undefined)) };
    const tiles = ['t0', 't1', 't2', 't3', 't4'];
    const r = await recognizeWithFallback(rec, 'w', { timeoutMs: 10, settleWaitMs: 1, deadlineMs: 5_000, loadTiles: async () => tiles });
    expect(r).toEqual({ ok: false, reason: 'TIMEOUT' });
    expect(calls).toHaveLength(MAX_ABANDONED_READS);
  });
});
