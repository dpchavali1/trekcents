import {
  invertRate,
  convertMinor,
  formatMoney,
  minorToDecimalString,
  parseAmountToMinor,
  parseRate,
  sumMinor,
} from '../../src/domain/money';
import { currencyExponent, isCurrencyCode, PINNED_CURRENCIES } from '../../src/domain/currencies';

describe('currency table', () => {
  test('pinned currencies are known with 2 decimals', () => {
    for (const c of PINNED_CURRENCIES) expect(currencyExponent(c)).toBe(2);
  });
  test('rejects unknown and fund codes', () => {
    expect(isCurrencyCode('XYZ')).toBe(false);
    expect(isCurrencyCode('XAU')).toBe(false);
    expect(() => currencyExponent('usd')).toThrow();
  });
});

describe('parseAmountToMinor', () => {
  test('parses Western and Indian grouping', () => {
    expect(parseAmountToMinor('1,234.50', 'USD')).toEqual({ ok: true, value: 123450 });
    expect(parseAmountToMinor('12,34,567', 'INR')).toEqual({ ok: true, value: 123456700 });
    expect(parseAmountToMinor('.5', 'INR')).toEqual({ ok: true, value: 50 });
  });
  test('AT-013: rejects negative, zero, malformed and over-precise input', () => {
    const err = (s: string, c = 'INR') => {
      const r = parseAmountToMinor(s, c);
      return r.ok ? null : r.error;
    };
    expect(err('')).toBe('EMPTY');
    expect(err('-1')).toBe('INVALID_FORMAT');
    expect(err('12cats')).toBe('INVALID_FORMAT');
    expect(err('.')).toBe('INVALID_FORMAT');
    expect(err('0.00')).toBe('NOT_POSITIVE');
    expect(err('1.001')).toBe('TOO_MANY_DECIMALS');
    expect(err('1.5', 'JPY')).toBe('TOO_MANY_DECIMALS');
  });
  test('AT-013: overflow limit is 1,000,000,000 major units', () => {
    expect(parseAmountToMinor('1000000000', 'INR')).toEqual({ ok: true, value: 100000000000 });
    expect(parseAmountToMinor('1000000000.01', 'INR')).toEqual({ ok: false, error: 'TOO_LARGE' });
    expect(parseAmountToMinor('99999999999999999999', 'KWD')).toEqual({ ok: false, error: 'TOO_LARGE' });
  });
  test('AT-012: JPY has 0 and KWD has 3 minor digits', () => {
    expect(parseAmountToMinor('1500', 'JPY')).toEqual({ ok: true, value: 1500 });
    expect(parseAmountToMinor('1.234', 'KWD')).toEqual({ ok: true, value: 1234 });
    expect(parseAmountToMinor('1.2345', 'KWD')).toEqual({ ok: false, error: 'TOO_MANY_DECIMALS' });
  });
});

describe('parseRate', () => {
  test('canonicalises decimal strings', () => {
    expect(parseRate('83.20')).toEqual({ ok: true, value: '83.2' });
    expect(parseRate('007')).toEqual({ ok: true, value: '7' });
    expect(parseRate('0.0123')).toEqual({ ok: true, value: '0.0123' });
  });
  test('AT-013: invalid rates', () => {
    expect(parseRate('0')).toEqual({ ok: false, error: 'NOT_POSITIVE' });
    expect(parseRate('-2')).toEqual({ ok: false, error: 'INVALID_FORMAT' });
    expect(parseRate('1e3')).toEqual({ ok: false, error: 'INVALID_FORMAT' });
    expect(parseRate('1.00000000001')).toEqual({ ok: false, error: 'TOO_MANY_DECIMALS' });
    expect(parseRate('1234567890123')).toEqual({ ok: false, error: 'TOO_LARGE' });
  });
});

describe('convertMinor', () => {
  test('AT-010: USD 25 at 83.2 into INR is exactly INR 2,080.00', () => {
    expect(convertMinor(2500, 'USD', '83.2', 'INR')).toEqual({ ok: true, value: 208000 });
  });
  test('same currency at rate 1 is identity', () => {
    expect(convertMinor(12345, 'INR', '1', 'INR')).toEqual({ ok: true, value: 12345 });
  });
  test('rounds once, HALF_UP, where floating point would drift', () => {
    // 0.1 * 3 in floats is 0.30000000000000004; exact math gives 0.30.
    expect(convertMinor(10, 'USD', '3', 'EUR')).toEqual({ ok: true, value: 30 });
    // 1 cent at 0.5 is exactly half a cent: HALF_UP gives 1; below half gives 0 (rejected).
    expect(convertMinor(1, 'USD', '0.5', 'EUR')).toEqual({ ok: true, value: 1 });
    expect(convertMinor(1, 'USD', '0.49', 'EUR')).toEqual({ ok: false, error: 'NOT_POSITIVE' });
  });
  test('AT-012: across 0-, 2- and 3-decimal currencies', () => {
    // JPY 1000 at 0.56 INR/JPY = INR 560.00
    expect(convertMinor(1000, 'JPY', '0.56', 'INR')).toEqual({ ok: true, value: 56000 });
    // KWD 1.234 at 270.5 INR/KWD = 333.797 → INR 333.80
    expect(convertMinor(1234, 'KWD', '270.5', 'INR')).toEqual({ ok: true, value: 33380 });
    // INR 100.00 at 0.0118 KWD/INR = 1.18 KWD → 1180 fils
    expect(convertMinor(10000, 'INR', '0.0118', 'KWD')).toEqual({ ok: true, value: 1180 });
  });
  test('AT-013: conversion overflow is rejected', () => {
    expect(convertMinor(100000000000, 'USD', '1000', 'INR')).toEqual({ ok: false, error: 'TOO_LARGE' });
  });
});

describe('formatting', () => {
  test('machine decimal strings', () => {
    expect(minorToDecimalString(208000, 'INR')).toBe('2080.00');
    expect(minorToDecimalString(5, 'USD')).toBe('0.05');
    expect(minorToDecimalString(-1234, 'KWD')).toBe('-1.234');
    expect(minorToDecimalString(1500, 'JPY')).toBe('1500');
  });
  test('AT-011: per-currency display, lakh grouping only for INR', () => {
    expect(formatMoney(1234567800, 'INR')).toBe('₹1,23,45,678.00');
    expect(formatMoney(1234567800, 'USD')).toBe('USD 12,345,678.00');
    expect(formatMoney(54000, 'CAD')).toBe('CAD 540.00');
    expect(formatMoney(-5000, 'EUR')).toBe('-€50.00');
    expect(formatMoney(1500, 'JPY')).toBe('¥1,500');
  });
  test('AT-011: unlike currencies are never summed', () => {
    expect(sumMinor([{ minor: 100, currencyCode: 'INR' }, { minor: 50, currencyCode: 'INR' }])).toBe(150);
    expect(() => sumMinor([{ minor: 100, currencyCode: 'INR' }, { minor: 50, currencyCode: 'USD' }])).toThrow();
  });
});

describe('invertRate (the rate as the other currency quotes it)', () => {
  test('83.2 INR per USD becomes about 0.0120192308 USD per INR, so 139 INR is about 1.67 USD', () => {
    const inv = invertRate('83.2');
    expect(inv).toEqual({ ok: true, value: '0.0120192308' });
    expect(convertMinor(13900, 'INR', (inv as { value: string }).value, 'USD')).toEqual({ ok: true, value: 167 });
  });
  test('exact inverses stay exact and are canonical', () => {
    expect(invertRate('0.5')).toEqual({ ok: true, value: '2' });
    expect(invertRate('4')).toEqual({ ok: true, value: '0.25' });
  });
  test('bad input is rejected like a typed rate', () => {
    expect(invertRate('0').ok).toBe(false);
    expect(invertRate('abc').ok).toBe(false);
    expect(invertRate('').ok).toBe(false);
  });
  test('an inverse that would round to zero is rejected', () => {
    expect(invertRate('999999999999').ok).toBe(false);
  });
});

describe('comma grouping never changes a mistyped decimal into a larger amount', () => {
  test.each(['12,50', '1,5', ',100', '100,', '1,,000', '1.2,3', '1234,567', '1,234,56'])('rejects %s for amounts and rates', (text) => {
    expect(parseAmountToMinor(text, 'USD')).toEqual({ ok: false, error: 'INVALID_FORMAT' });
    expect(parseRate(text)).toEqual({ ok: false, error: 'INVALID_FORMAT' });
  });
  test.each(['1,234,567.89', '12,34,567.89'])('preserves valid grouping %s', (text) => {
    expect(parseAmountToMinor(text, 'USD')).toEqual({ ok: true, value: 123456789 });
    expect(parseRate(text)).toEqual({ ok: true, value: '1234567.89' });
  });
});
