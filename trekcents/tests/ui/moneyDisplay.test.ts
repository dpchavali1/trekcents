import { applyLanguage } from '../../src/i18n/core';
import { formatMoney, formatMoneyCode } from '../../src/i18n/money';
import { formatMoney as domainFormatMoney, formatMoneyCode as domainFormatMoneyCode } from '../../src/domain/money';

test('currency display works with Hermes-style Intl that rejects BigInt, retaining exact fractions', () => {
  const original = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format')!;
  Object.defineProperty(Intl.NumberFormat.prototype, 'format', {
    configurable: true,
    get(this: Intl.NumberFormat) {
      const format = original.get!.call(this) as (value: number | bigint) => string;
      return (value: number | bigint) => {
        if (typeof value === 'bigint') throw new TypeError('Cannot convert BigInt to number');
        return format(value);
      };
    },
  });
  try {
    for (const lang of ['en', 'hi', 'te'] as const) {
      applyLanguage(lang);
      expect(formatMoney(123456, 'INR')).toBe('₹1,234.56');
      expect(formatMoneyCode(-123456, 'USD')).toBe('-USD 1,234.56');
      expect(formatMoneyCode(123, 'JPY')).toBe('JPY 123');
      expect(formatMoneyCode(123456, 'KWD')).toBe('KWD 123.456');
      expect(formatMoneyCode(Number.MAX_SAFE_INTEGER, 'INR')).toBe('INR 9,00,71,99,25,47,409.91');
    }
  } finally { Object.defineProperty(Intl.NumberFormat.prototype, 'format', original); applyLanguage('en'); }
});

// Design review 2026-11-11 F4: one display formatter on the phone, the web and the worker. Grouping follows the
// currency (lakh only for INR), not the app language, and amounts keep their decimals.
test('the app formatter is the domain formatter, whatever the app language', () => {
  expect(formatMoney).toBe(domainFormatMoney);
  expect(formatMoneyCode).toBe(domainFormatMoneyCode);
  try {
    for (const lang of ['en', 'hi', 'te'] as const) {
      applyLanguage(lang);
      expect(formatMoney(123456700, 'INR')).toBe('₹12,34,567.00');
      expect(formatMoney(235000, 'INR')).toBe('₹2,350.00');
      expect(formatMoney(235050, 'INR')).toBe('₹2,350.50');
      expect(formatMoney(123456700, 'USD')).toBe('USD 1,234,567.00');
      expect(formatMoney(123456700, 'EUR')).toBe('€1,234,567.00');
      expect(formatMoney(123456700, 'GBP')).toBe('£1,234,567.00');
      expect(formatMoney(1234567, 'JPY')).toBe('¥1,234,567');
      expect(formatMoney(-123456700, 'INR')).toBe('-₹12,34,567.00');
      expect(formatMoney(-123456700, 'EUR')).toBe('-€1,234,567.00');
      expect(formatMoney(-5, 'USD')).toBe('-USD 0.05');
      expect(formatMoney(0, 'INR')).toBe('₹0.00');
      expect(formatMoneyCode(123456700, 'EUR')).toBe('EUR 1,234,567.00');
      expect(formatMoneyCode(-1234567, 'JPY')).toBe('-JPY 1,234,567');
    }
  } finally { applyLanguage('en'); }
});
