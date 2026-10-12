import { dateBucketMatches, findLikelyDuplicate, isLikelyDuplicate } from '../../src/share/duplicate';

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
});
