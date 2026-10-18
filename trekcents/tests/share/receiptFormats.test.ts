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
