import { recognizeWithFallback, type TextRecognizer } from '../../src/share/ocr';
import { scanReadsAmount, shareReadUseful } from '../../src/share/ocrAccept';
import { billArithmeticOff, billMissingTotal } from '../../src/share/receipt';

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

describe('billArithmeticOff', () => {
  it('is true when subtotal plus charges is not the total', () => {
    expect(billArithmeticOff(['Subtotal 100.00', 'Tax 10.00', 'Total 11.00'])).toBe(true);
    expect(billArithmeticOff(['Subtotal 100.00', 'Service charge 5.00', 'Total 100.00'])).toBe(true);
  });
  it('keeps a mismatch found before an intermediate total', () => {
    expect(billArithmeticOff(['Subtotal 100.00', 'Tax 10.00', 'Total 11.00', 'Grand Total 11.00'])).toBe(true);
  });
  it.each([
    ['tax and fees', ['Subtotal 100.00', 'Tax 8.25', 'Delivery fee 2.00', 'Total 110.25']],
    ['a discount', ['Subtotal 100.00', 'Discount 10.00', 'Tax 9.00', 'Total 99.00']],
    ['a printed negative', ['Subtotal 100.00', 'Promo -5.00', 'Total 95.00']],
    ['percentages on tax lines', ['Sub Total 200.00', 'CGST 2.5% 5.00', 'SGST 2.5% 5.00', 'Round off 0.00', 'Grand Total 210.00']],
    ['a positive round-off', ['Subtotal 130.00', 'CGST 2.5% 3.25', 'SGST 2.5% 3.25', 'Round off 0.50', 'Total 137.00']],
    ['a negative round-off', ['Subtotal 130.00', 'CGST 2.5% 3.30', 'SGST 2.5% 3.30', 'Round off -0.60', 'Total 136.00']],
    ['a rounding line', ['Subtotal 9.98', 'Rounding 0.02', 'Total 10.00']],
    ['unlabelled included tax', ['Subtotal 22,50 €', 'IVA 10% 2,05', 'Total a pagar 22,50 €']],
    ['tax already included', ['Subtotal 120.00', 'VAT included 20.00', 'Total 120.00']],
    ['a pre-tax total restating the subtotal', ['Subtotal ₹20,338.14', 'Total excluding tax ₹20,338.14', 'GST - India (18% on ₹20,338.14) ₹3,660.87', 'Total ₹23,999.01', 'Amount paid ₹23,999.01']],
    ['a before-tax amount', ['Subtotal 100.00', 'Amount before tax 100.00', 'Taxable value 100.00', 'VAT 20.00', 'Total 120.00']],
    ['a tip after an intermediate total', ['Subtotal 50.00', 'Tax 5.00', 'Total 55.00', 'Tip 10.00', 'Total with tip 65.00']],
    ['one-cent rounding per line', ['Subtotal 10.00', 'CGST 0.25', 'SGST 0.25', 'Total 10.51']],
    ['decimal commas', ['Zwischensumme 10,00 €', 'Subtotal 10,00 €', 'MwSt 1,90 €', 'Total 11,90 €']],
    ['no subtotal printed', ['Coffee 4.00', 'Tax 0.40', 'Total 9.99']],
    ['no total printed', ['Subtotal 100.00', 'Tax 10.00']],
  ])('is false with %s', (_name, lines) => {
    expect(billArithmeticOff(lines)).toBe(false);
  });
  it.each((require('./fixtures/receipt-formats.json') as { supported: { id: string; text: string }[] }).supported.map((r) => [r.id, r.text]))(
    'a correct receipt (%s) is never flagged', (_id, text) => {
      expect(billArithmeticOff(text.split('\n'))).toBe(false);
    },
  );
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

  it.each([
    ['sharing', share],
    ['explicit scan', scanReadsAmount],
  ])('%s re-reads a bill whose parts do not add up to its total', async (_name, accept) => {
    // The whole-image read dropped a digit from the total; the bands read it correctly.
    const misread = ['CAFE', 'Subtotal 100.00', 'Tax 10.00', 'Total 11.00'];
    expect(accept(misread.join('\n'))).toBe(false);
    const rec = byUri({ w: misread, t0: ['CAFE', 'Subtotal 100.00'], t1: ['Tax 10.00', 'Total 110.00'] });
    const r = await recognizeWithFallback(rec, 'w', { loadTiles: async () => ['t0', 't1'], accept });
    expect(rec.calls).toEqual(['w', 't0', 't1']);
    expect(r.ok && r.text).toContain('Total 110.00');
  });

  it('keeps the whole-image read when the bands find no total either', async () => {
    const rec = byUri({ w: ['CAFE', 'Subtotal INR 100.00'], t0: ['CAFE'], t1: ['Subtotal INR 100.00'] });
    const r = await recognizeWithFallback(rec, 'w', { loadTiles: async () => ['t0', 't1'], accept: share });
    expect(r).toMatchObject({ ok: true, text: 'CAFE\nSubtotal INR 100.00' });
  });
});
