// Currency picker data (spec 3.1, 5.1): every table code has a name; search
// is by code, name or alias, pinned first, deterministic.
import { allCurrencyCodes, PINNED_CURRENCIES } from '../../src/domain/currencies';
import { CURRENCY_NAMES, searchCurrencies } from '../../src/domain/currencyNames';
import { conversionText, formatMoneyCode } from '../../src/domain/money';

const codes = allCurrencyCodes();

test('names cover exactly the versioned currency table', () => {
  expect(Object.keys(CURRENCY_NAMES).sort()).toEqual(codes);
});

test('empty search lists the pinned codes first, then the rest alphabetically', () => {
  const all = searchCurrencies('', codes, PINNED_CURRENCIES);
  expect(all.slice(0, 6)).toEqual(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']);
  expect(all).toHaveLength(codes.length);
  expect(new Set(all).size).toBe(codes.length);
});

test('code prefix matches come before name and alias matches', () => {
  expect(searchCurrencies('us', codes, PINNED_CURRENCIES)[0]).toBe('USD');
  expect(searchCurrencies('dirham', codes, PINNED_CURRENCIES)).toEqual(['AED', 'MAD']);
  expect(searchCurrencies('Rupee', codes, PINNED_CURRENCIES)).toContain('INR');
  expect(searchCurrencies('dubai', codes, PINNED_CURRENCIES)).toEqual(['AED']);
  expect(searchCurrencies('zzz', codes, PINNED_CURRENCIES)).toEqual([]);
});

test('code-form money keeps the ISO code and the currency’s decimals', () => {
  expect(formatMoneyCode(208000, 'INR')).toBe('INR 2,080.00');
  expect(formatMoneyCode(1500, 'JPY')).toBe('JPY 1,500');
  expect(formatMoneyCode(1234, 'KWD')).toBe('KWD 1.234');
  expect(
    conversionText({ originalAmountMinor: 2500, originalCurrencyCode: 'USD', rateToGroupCurrency: '83.2', convertedGroupAmountMinor: 208000 }, 'INR'),
  ).toBe('USD 25.00 × 83.2 = INR 2,080.00');
});
