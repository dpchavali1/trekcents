import { dateBucketMatches, duplicateLevel, findDuplicate, findLikelyDuplicate, isLikelyDuplicate } from '../../src/share/duplicate';

const exp = (over: Partial<{ originalCurrencyCode: string; originalAmountMinor: number; description: string; expenseDate: string }> = {}) => ({
  originalCurrencyCode: 'INR', originalAmountMinor: 185000, description: 'Uber', expenseDate: '2026-10-12', ...over,
});
const cand = { amountMinor: 185000, currencyCode: 'INR', merchant: 'UBER', transactionDate: undefined as string | undefined };
const TODAY = '2026-10-12';

describe('duplicate fingerprint', () => {
  test('same currency, amount, merchant and recent date is a likely duplicate', () => {
    expect(isLikelyDuplicate(cand, exp(), TODAY)).toBe(true);
  });
  test('different amount, currency or merchant is not', () => {
    expect(isLikelyDuplicate(cand, exp({ originalAmountMinor: 185001 }), TODAY)).toBe(false);
    expect(isLikelyDuplicate(cand, exp({ originalCurrencyCode: 'USD' }), TODAY)).toBe(false);
    expect(isLikelyDuplicate(cand, exp({ description: 'Lunch' }), TODAY)).toBe(false);
  });
  test('without a merchant the amount and date bucket decide', () => {
    expect(isLikelyDuplicate({ ...cand, merchant: undefined }, exp({ description: 'Lunch' }), TODAY)).toBe(true);
  });
  test('without a currency or amount nothing matches', () => {
    expect(isLikelyDuplicate({ ...cand, currencyCode: undefined }, exp(), TODAY)).toBe(false);
    expect(isLikelyDuplicate({ ...cand, amountMinor: undefined }, exp(), TODAY)).toBe(false);
  });
  test('detected date matches within one day only', () => {
    expect(dateBucketMatches('2026-10-11', '2026-10-12', TODAY)).toBe(true);
    expect(dateBucketMatches('2026-10-10', '2026-10-12', TODAY)).toBe(false);
  });
  test('no detected date: only expenses from the last few days count', () => {
    expect(dateBucketMatches(undefined, '2026-10-09', TODAY)).toBe(true);
    expect(dateBucketMatches(undefined, '2026-10-08', TODAY)).toBe(false);
    expect(isLikelyDuplicate(cand, exp({ expenseDate: '2026-08-01' }), TODAY)).toBe(false);
  });
  test('findLikelyDuplicate skips deleted expenses and returns the match', () => {
    const live = { expense: exp(), deleted: false };
    expect(findLikelyDuplicate(cand, [{ expense: exp(), deleted: true }], TODAY)).toBeNull();
    expect(findLikelyDuplicate(cand, [{ expense: exp({ description: 'x' }), deleted: false }, live], TODAY)).toBe(live);
  });

  describe('confidence levels', () => {
    const dated = { ...cand, transactionDate: '2026-10-12' };
    test('same amount, merchant and date is EXACT', () => {
      expect(duplicateLevel(dated, exp(), TODAY)).toBe('EXACT');
    });
    test('merchant matches and the date is a day off, or no date was detected: PROBABLE', () => {
      expect(duplicateLevel({ ...dated, transactionDate: '2026-10-11' }, exp(), TODAY)).toBe('PROBABLE');
      expect(duplicateLevel(cand, exp(), TODAY)).toBe('PROBABLE');
    });
    test('no merchant to compare is only POSSIBLE', () => {
      expect(duplicateLevel({ ...dated, merchant: undefined }, exp({ description: 'Lunch' }), TODAY)).toBe('POSSIBLE');
    });
    test('a cleaned bank name still matches what the user typed', () => {
      expect(duplicateLevel({ ...dated, merchant: 'Joes Coffee' }, exp({ description: "Joe's coffee" }), TODAY)).toBe('EXACT');
    });
    test('findDuplicate returns the strongest match', () => {
      const weak = { expense: exp({ expenseDate: '2026-10-11' }), deleted: false };
      const strong = { expense: exp(), deleted: false };
      expect(findDuplicate(dated, [weak, strong], TODAY)).toEqual({ match: strong, level: 'EXACT' });
    });
  });
});
