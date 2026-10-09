import { applyLanguage } from '../../src/i18n/core';
import { formatMoney, formatMoneyCode } from '../../src/i18n/money';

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
