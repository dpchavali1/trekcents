import { recognizeWithFallback, type TextRecognizer } from '../../src/share/ocr';
import { scanReadsAmount, shareReadUseful } from '../../src/share/ocrAccept';
import { billMissingTotal } from '../../src/share/receipt';

const byUri = (map: Record<string, string[]>): TextRecognizer & { calls: string[] } => {
  const calls: string[] = [];
  return { calls, recognizeLines: (u) => (calls.push(u), Promise.resolve(map[u] ?? [])) };
};
const share = (text: string) => shareReadUseful(text, 'c1', Date.UTC(2026, 10, 3), false);

describe('billMissingTotal', () => {
  it('is true for parts of a bill with no total', () => {
    expect(billMissingTotal(['CAFE', 'Subtotal INR 100.00'])).toBe(true);
    expect(billMissingTotal(['Coffee 4.00', 'Tax 0.40'])).toBe(true);
    expect(billMissingTotal(['Food 50.00', 'Tip 5.00'])).toBe(true);
  });
  it('is false once a total is printed, or when nothing looks like a bill', () => {
    expect(billMissingTotal(['CAFE', 'Subtotal INR 100.00', 'Total INR 110.00'])).toBe(false);
    expect(billMissingTotal(['Paid to Cafe', '₹500', 'UPI transaction ID 123456789012'])).toBe(false);
    expect(billMissingTotal([])).toBe(false);
  });
});

describe('acceptance: a subtotal-only read is not a finished bill', () => {
  it.each([
    ['sharing', share],
    ['explicit scan', scanReadsAmount],
  ])('%s rejects it, so the bands are read and the total is found', async (_name, accept) => {
    expect(accept('CAFE\nSubtotal INR 100.00')).toBe(false);
    const rec = byUri({ w: ['CAFE', 'Subtotal INR 100.00'], t0: ['CAFE', 'Subtotal INR 100.00'], t1: ['Total INR 110.00'] });
    const r = await recognizeWithFallback(rec, 'w', { loadTiles: async () => ['t0', 't1'], accept });
    expect(rec.calls).toEqual(['w', 't0', 't1']);
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.text).toContain('Total INR 110.00');
  });

  it.each([
    ['sharing', share],
    ['explicit scan', scanReadsAmount],
  ])('%s still accepts payment screenshots and complete bills on the first read', (_name, accept) => {
    expect(accept('Paid to Cafe\n₹500\nUPI transaction ID 123456789012')).toBe(true);
    expect(accept('CAFE\nCoffee 4.00\nSubtotal 4.00\nTax 0.40\nTotal 4.40')).toBe(true);
  });

  it('keeps the whole-image read when the bands find no total either', async () => {
    const rec = byUri({ w: ['CAFE', 'Subtotal INR 100.00'], t0: ['CAFE'], t1: ['Subtotal INR 100.00'] });
    const r = await recognizeWithFallback(rec, 'w', { loadTiles: async () => ['t0', 't1'], accept: share });
    expect(r).toMatchObject({ ok: true, text: 'CAFE\nSubtotal INR 100.00' });
  });
});
