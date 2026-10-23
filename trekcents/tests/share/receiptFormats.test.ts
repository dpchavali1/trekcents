import { parseSharedText } from '../../src/share/parser';
import fixtures from './fixtures/receipt-formats.json';

interface Sample { id: string; text: string; amountText?: string | null; currencyCode?: string | null }

// Synthetic receipt texts across common formats (see _note in the fixture). `supported` guards against
// regressions; `known_gaps` documents what the parser does not yet read, so a fix is noticed and promoted.
const parse = (s: Sample) => parseSharedText(s.text, 'c', 1, { sourceKind: 'IMAGE' });

describe('receipt formats', () => {
  it.each((fixtures.supported as Sample[]).map((s) => [s.id, s] as const))('%s: amount and currency', (_id, s) => {
    const p = parse(s);
    expect(p.amountText ?? null).toBe(s.amountText ?? null);
    expect(p.currencyCode ?? null).toBe(s.currencyCode ?? null);
  });

  it('known gaps are still gaps (promote a sample to `supported` when this fails)', () => {
    const fixed = (fixtures.known_gaps as Sample[]).filter((s) => {
      const p = parse(s);
      return (p.amountText ?? null) === (s.amountText ?? null) && (p.currencyCode ?? null) === (s.currencyCode ?? null);
    });
    expect(fixed.map((s) => s.id)).toEqual([]);
  });
});

describe('decimal comma needs a currency marker', () => {
  const p = (text: string) => parseSharedText(text, 'c', 1, { sourceKind: 'IMAGE' });
  it.each([
    ['suffix symbol', 'Paid 12,00 €', '12.00', 'EUR'],
    ['prefix code with thousands', 'Total EUR 1.234,56', '1234.56', 'EUR'],
    ['Swiss franc', 'Paid CHF 8,10', '8.10', 'CHF'],
    ['real', 'Total R$ 35,09', '35.09', 'BRL'],
  ])('reads %s', (_n, text, amount, cur) => {
    expect(p(text)).toMatchObject({ amountText: amount, currencyCode: cur });
  });
  it.each([
    'Paid 8,10',
    'Total 1.234,56',
    'Order 12,50 confirmed',
    'Paid ₹8,10',
  ])('does not guess without a marker: %s', (text) => {
    expect(p(text).amountText).toBeUndefined();
  });
  it('never reads 1.234,56 as 1.23456', () => {
    expect(p('Paid USD 1.234,56').amountText).not.toBe('1.23456');
  });
});

describe('local currency markers and amount-due reminders', () => {
  const p = (text: string) => parseSharedText(text, 'c', 1, { sourceKind: 'IMAGE' });
  it.each([
    ['yen sign', 'Paid ¥1,200 at Lawson', '1200', 'JPY'],
    ['yen kanji', 'Total 2,500円', '2500', 'JPY'],
    ['won', 'Paid 12,000원 at CU', '12000', 'KRW'],
    ['ringgit', 'Paid RM 45.90 at Tealive', '45.90', 'MYR'],
  ])('reads %s', (_n, text, amount, cur) => {
    expect(p(text)).toMatchObject({ amountText: amount, currencyCode: cur });
  });
  it('does not read RM inside a word', () => {
    expect(p('Paid for FARM 45.90').currencyCode).not.toBe('MYR');
  });
  it.each(['Your bill is ready\nAmount due $50.00\nDue Nov 3', 'Amount due: Rs 1,200 by 5 Nov'])('ignores amount due: %s', (text) => {
    expect(p(text)).toMatchObject({ rejectedReason: 'NON_EXPENSE' });
  });
});
