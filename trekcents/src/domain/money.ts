// Exact money: integer minor units, decimal-string rates, BigInt for the one
// multiplication that converts currencies. No floating point touches money.
import { currencyExponent } from './currencies';
import { normalizeDecimalInput } from './decimalInput';

// Largest single expense, in major units of the group currency (spec 5.1).
export const MAX_EXPENSE_MAJOR = 1_000_000_000;
// Typed exchange rates: up to 12 integer digits and 10 decimal places.
export const MAX_RATE_INT_DIGITS = 12;
export const MAX_RATE_DECIMALS = 10;

export type MoneyError =
  | 'EMPTY'
  | 'INVALID_FORMAT'
  | 'NOT_POSITIVE'
  | 'TOO_MANY_DECIMALS'
  | 'TOO_LARGE';

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: MoneyError };

const pow10 = (n: number): bigint => 10n ** BigInt(n);

export function maxMinor(exponent: number): number {
  return MAX_EXPENSE_MAJOR * 10 ** exponent;
}

// Splits "1,234.50" into digit strings after validating comma grouping.
function splitDecimal(input: string): { int: string; frac: string } | MoneyError {
  const s = normalizeDecimalInput(String(input));
  if (s === null) return 'INVALID_FORMAT';
  if (!s) return 'EMPTY';
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return 'INVALID_FORMAT';
  return { int: m[1] || '0', frac: m[2] || '' };
}

// User-typed amount → positive integer minor units for the given currency.
export function parseAmountToMinor(input: string, currencyCode: string): Parsed<number> {
  const exponent = currencyExponent(currencyCode);
  const parts = splitDecimal(input);
  if (typeof parts === 'string') return { ok: false, error: parts };
  if (parts.frac.length > exponent) return { ok: false, error: 'TOO_MANY_DECIMALS' };
  const minor = BigInt(parts.int) * pow10(exponent) + BigInt(parts.frac.padEnd(exponent, '0') || '0');
  if (minor <= 0n) return { ok: false, error: 'NOT_POSITIVE' };
  if (minor > BigInt(maxMinor(exponent))) return { ok: false, error: 'TOO_LARGE' };
  return { ok: true, value: Number(minor) };
}

// User-typed rate → canonical decimal string ("83.20" → "83.2"). The string is
// what gets stored; it is never round-tripped through a JS number.
export function parseRate(input: string): Parsed<string> {
  const parts = splitDecimal(input);
  if (typeof parts === 'string') return { ok: false, error: parts };
  const int = parts.int.replace(/^0+(?=\d)/, '');
  const frac = parts.frac.replace(/0+$/, '');
  if (frac.length > MAX_RATE_DECIMALS) return { ok: false, error: 'TOO_MANY_DECIMALS' };
  if (int.length > MAX_RATE_INT_DIGITS) return { ok: false, error: 'TOO_LARGE' };
  if (/^0*$/.test(int + frac)) return { ok: false, error: 'NOT_POSITIVE' };
  return { ok: true, value: frac ? int + '.' + frac : int };
}

// The same rate quoted the other way round: "1 USD = 83.2 INR" -> "1 INR = 0.0120192307 USD". Exact BigInt
// division, rounded HALF_UP at MAX_RATE_DECIMALS. Rejects a result that would round to zero.
export function invertRate(input: string): Parsed<string> {
  const r = parseRate(input);
  if (!r.ok) return r;
  const [rInt, rFrac = ''] = r.value.split('.');
  const n = BigInt(rInt + rFrac);
  const scale = pow10(rFrac.length + MAX_RATE_DECIMALS);
  const q = (scale * 2n + n) / (n * 2n);
  return parseRate(`${q / pow10(MAX_RATE_DECIMALS)}.${String(q % pow10(MAX_RATE_DECIMALS)).padStart(MAX_RATE_DECIMALS, '0')}`);
}

// 1 unit of `from` = `rate` units of `to`. Multiplies exactly, then rounds
// once, HALF_UP, to the target minor unit (spec 5.1).
export function convertMinor(
  originalMinor: number,
  fromCurrencyCode: string,
  rate: string,
  toCurrencyCode: string,
): Parsed<number> {
  if (!Number.isSafeInteger(originalMinor) || originalMinor <= 0) return { ok: false, error: 'NOT_POSITIVE' };
  const r = parseRate(rate);
  if (!r.ok) return r;
  const fromExp = currencyExponent(fromCurrencyCode);
  const toExp = currencyExponent(toCurrencyCode);
  const [rInt, rFrac = ''] = r.value.split('.');
  const rateScaled = BigInt(rInt + rFrac);
  const num = BigInt(originalMinor) * rateScaled * pow10(toExp);
  const den = pow10(fromExp + rFrac.length);
  const rounded = (num * 2n + den) / (den * 2n);
  if (rounded <= 0n) return { ok: false, error: 'NOT_POSITIVE' };
  if (rounded > BigInt(maxMinor(toExp))) return { ok: false, error: 'TOO_LARGE' };
  return { ok: true, value: Number(rounded) };
}

// Machine-readable decimal string with "." separator, e.g. for CSV.
export function minorToDecimalString(minor: number, currencyCode: string): string {
  const exponent = currencyExponent(currencyCode);
  const neg = minor < 0;
  const digits = String(Math.abs(minor)).padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const frac = digits.slice(digits.length - exponent);
  return (neg ? '-' : '') + whole + (exponent ? '.' + frac : '');
}

const SYMBOLS: Readonly<Record<string, string>> = { INR: '₹', EUR: '€', GBP: '£', JPY: '¥' };

function groupDigits(whole: string, indian: boolean): string {
  if (!indian || whole.length <= 3) return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + whole.slice(-3);
}

// Display formatting. INR uses lakh grouping. Currencies whose symbol is
// shared ($ for USD/CAD/AUD/...) always show the ISO code instead.
export function formatMoney(minor: number, currencyCode: string): string {
  const dec = minorToDecimalString(Math.abs(minor), currencyCode);
  const [whole, frac] = dec.split('.');
  const body = groupDigits(whole, currencyCode === 'INR') + (frac ? '.' + frac : '');
  const sym = SYMBOLS[currencyCode];
  return (minor < 0 ? '-' : '') + (sym ? sym + body : currencyCode + ' ' + body);
}

// Always with the ISO code: "INR 2,080.00" (spec 2.6, symbols collide).
export function formatMoneyCode(minor: number, currencyCode: string): string {
  const [whole, frac] = minorToDecimalString(Math.abs(minor), currencyCode).split('.');
  return `${minor < 0 ? '-' : ''}${currencyCode} ${groupDigits(whole, currencyCode === 'INR')}${frac ? '.' + frac : ''}`;
}

// "USD 25.00 × 83.2 = INR 2,080.00" (spec 5.1), from the stored values only.
export function conversionText(e: {
  originalAmountMinor: number;
  originalCurrencyCode: string;
  rateToGroupCurrency: string;
  convertedGroupAmountMinor: number;
}, groupCurrencyCode: string): string {
  return `${formatMoneyCode(e.originalAmountMinor, e.originalCurrencyCode)} × ${e.rateToGroupCurrency} = ${formatMoneyCode(e.convertedGroupAmountMinor, groupCurrencyCode)}`;
}

// Only amounts in the same currency may be added together (spec 2.3).
export function sumMinor(amounts: readonly { minor: number; currencyCode: string }[]): number {
  if (!amounts.length) return 0;
  const code = amounts[0].currencyCode;
  let total = 0;
  for (const a of amounts) {
    if (a.currencyCode !== code) throw new Error('Cannot add ' + a.currencyCode + ' to ' + code);
    total += a.minor;
  }
  if (!Number.isSafeInteger(total)) throw new Error('Total exceeds safe integer range');
  return total;
}
