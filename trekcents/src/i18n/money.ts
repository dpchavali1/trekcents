// Locale presentation only; calculations and CSV continue to use exact domain
// values. The whole part of a safe integer minor amount is also a safe
// integer. Format that number; append the exact fraction from the string.
// Hermes Intl.NumberFormat does not accept BigInt on all supported devices.
import { minorToDecimalString } from '../domain/money';
import { locale } from './core';
function body(minor: number, code: string) {
  const [whole, fraction] = minorToDecimalString(Math.abs(minor), code).split('.');
  const formatted = new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(Number(whole));
  // formatToParts is missing on some Hermes builds (seen on iOS); read the separator off a formatted 1.1 instead.
  const probe = new Intl.NumberFormat(locale());
  const point = typeof probe.formatToParts === 'function'
    ? probe.formatToParts(1.1).find(p => p.type === 'decimal')?.value ?? '.'
    : probe.format(1.1).replace(/[0-9०-९౦-౯]/g, '').charAt(0) || '.';
  return formatted + (fraction ? point + fraction : '');
}
export function formatMoney(minor: number, code: string) {
  const symbol = ({ INR: '₹', EUR: '€', GBP: '£' } as Record<string, string>)[code];
  return (minor < 0 ? '-' : '') + (symbol ?? code + ' ') + body(minor, code);
}
export function formatMoneyCode(minor: number, code: string) {
  return (minor < 0 ? '-' : '') + code + ' ' + body(minor, code);
}
export function conversionText(e: { originalAmountMinor: number; originalCurrencyCode: string; rateToGroupCurrency: string; convertedGroupAmountMinor: number }, code: string) {
  return `${formatMoneyCode(e.originalAmountMinor, e.originalCurrencyCode)} × ${e.rateToGroupCurrency} = ${formatMoneyCode(e.convertedGroupAmountMinor, code)}`;
}
