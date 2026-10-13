import { recognizeImageText, type TextRecognizer } from '../../src/share/ocr';
import { MAX_SHARED_TEXT, parseSharedText } from '../../src/share/parser';
import { findLikelyDuplicate } from '../../src/share/duplicate';

const CITI = [
  'Citi Double Cash Card - 4197',
  '$31.44',
  'ROYAL TEA ONE',
  'Pending',
  'Purchased on Oct 11, 2026 08:00 PM ET',
  'On your statement as SQ *GRAND ROYAL TEA Highland USA',
];
const PHONEPE = [
  'Transaction Successful',
  '07:53 PM on 18 Sep 2026',
  'Paid to SPOTIFY',
  '₹139',
  'XXXXXXXX6988',
  'UTR: 104073070263',
];
const ocr = (lines: string[]) => parseSharedText(lines.join('\n'), 'o1', 1000, { sourceKind: 'IMAGE' });

describe('OCR text through the shared parser', () => {
  test('Citi card detail: standalone amount, merchant on the next line, textual date, Pending is not rejected', () => {
    const c = ocr(CITI);
    expect(c.sourceKind).toBe('IMAGE');
    expect(c.rejectedReason).toBeUndefined();
    expect(c.amountText).toBe('31.44');
    expect(c.amountMinor).toBe(3144);
    expect(c.currencyCode).toBe('USD');
    expect(c.currencyAssumed).toBe(true);
    expect(c.confidence.currency).toBe('LOW');
    expect(c.merchant).toBe('Royal Tea One');
    expect(c.transactionDate).toBe('2026-10-11');
    expect(JSON.stringify(c)).not.toMatch(/4197/);
  });

  test('PhonePe receipt: Paid to merchant, rupee amount, date; no UTR or card digits leak', () => {
    const c = ocr(PHONEPE);
    expect(c.rejectedReason).toBeUndefined();
    expect(c.amountText).toBe('139');
    expect(c.currencyCode).toBe('INR');
    expect(c.currencyAssumed).toBeUndefined();
    expect(c.merchant).toBe('Spotify');
    expect(c.descriptionSuggestion).toBe('Spotify');
    expect(c.transactionDate).toBe('2026-09-18');
    expect(JSON.stringify(c)).not.toMatch(/6988|104073070263/);
  });

  test('merchant on the line after a bare "Paid to"', () => {
    const c = ocr(['Paid to', 'SPOTIFY INDIA', '₹139', 'UTR: 104073070263']);
    expect(c.merchant).toBe('Spotify');
  });

  test.each([
    ['Declined', 'FAILED'],
    ['Transaction Failed', 'FAILED'],
    ['Payment cancelled', 'FAILED'],
    ['Refund processed', 'REVERSAL'],
  ])('a %s screen is rejected', (word, reason) => {
    expect(ocr([...CITI, word]).rejectedReason).toBe(reason);
  });

  test.each([
    ['Oct 11, 2026', '2026-10-11'],
    ['18 Sep 2026', '2026-09-18'],
    ['1st March 2026', '2026-03-01'],
    ['Feb 30, 2026', undefined],
  ])('textual date %s', (text, iso) => {
    expect(parseSharedText(`₹10 paid to X on ${text}`, 'd').transactionDate).toBe(iso);
  });

  test('OCR output is capped at the parser limit', () => {
    const c = ocr([`${'x\n'.repeat(MAX_SHARED_TEXT)}`, '₹500']);
    expect(c.amountText).toBeUndefined();
  });

  test('assumed USD does not match an INR expense of the same minor amount, but matches a USD one', () => {
    const c = ocr(CITI);
    const exp = (cur: string) => ({ expense: { originalCurrencyCode: cur, originalAmountMinor: 3144, description: 'Royal Tea One', expenseDate: '2026-10-11' }, deleted: false });
    expect(findLikelyDuplicate(c, [exp('INR')], '2026-10-12')).toBeNull();
    expect(findLikelyDuplicate(c, [exp('USD')], '2026-10-12')).not.toBeNull();
  });
});

describe('recognizeImageText', () => {
  const rec = (fn: () => Promise<string[]>): TextRecognizer => ({ recognizeLines: fn });
  test('joins lines', async () => {
    expect(await recognizeImageText(rec(async () => ['a', 'b']), 'file:///x.jpg')).toEqual({ ok: true, text: 'a\nb' });
  });
  test('empty output', async () => {
    expect(await recognizeImageText(rec(async () => ['  ', '']), 'u')).toEqual({ ok: false, reason: 'EMPTY' });
  });
  test('native error never leaks its message', async () => {
    const r = await recognizeImageText(rec(async () => { throw new Error('/secret/path 1234'); }), 'u');
    expect(r).toEqual({ ok: false, reason: 'ERROR' });
  });
  test('times out', async () => {
    const r = await recognizeImageText(rec(() => new Promise(() => undefined)), 'u', 20);
    expect(r).toEqual({ ok: false, reason: 'TIMEOUT' });
  });
  test('no recognizer on this platform', async () => {
    expect(await recognizeImageText(null, 'u')).toEqual({ ok: false, reason: 'UNAVAILABLE' });
  });
});

describe('recognizer contract', () => {
  test('recognizeLayout is optional and does not change the text result', async () => {
    const lines = ['Paid to SPOTIFY', '₹139'];
    const withLayout: TextRecognizer = {
      recognizeLines: async () => lines,
      recognizeLayout: async () => lines.map((text, i) => ({ text, left: 0.1, top: 0.1 * i, width: 0.5, height: 0.05 })),
    };
    expect(await recognizeImageText(withLayout, 'file:///x.jpg')).toEqual({ ok: true, text: 'Paid to SPOTIFY\n₹139' });
    expect(await recognizeImageText({ recognizeLines: async () => lines }, 'file:///x.jpg')).toEqual({ ok: true, text: 'Paid to SPOTIFY\n₹139' });
  });
});
