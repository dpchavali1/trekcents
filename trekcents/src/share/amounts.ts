// Picks the transaction amount out of text that may mention several money values
// (purchase, balance, tip, cashback, ...). Each mention is scored from the words around it.
import { isCurrencyCode } from '../domain/currencies';
import { normalizeDecimalInput } from '../domain/decimalInput';
import { MAX_EXPENSE_MAJOR } from '../domain/money';

export type AmountConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

export interface AmountChoice {
  amountText: string;
  currencyCode: string;
  assumed?: boolean; // a bare "$" read as USD
}

export interface AmountResult {
  amountText?: string;
  currencyCode?: string;
  assumed?: boolean;
  confidence: AmountConfidence;
  alternatives: AmountChoice[]; // other plausible purchase amounts, best first, at most 3
}

export const ISO_CODES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'CAD', 'AUD', 'JPY', 'KWD', 'THB', 'CHF', 'CNY', 'HKD', 'NZD', 'MYR', 'SAR', 'QAR', 'OMR', 'BHD', 'ZAR', 'LKR', 'NPR', 'BDT', 'BRL', 'MXN', 'KRW', 'PLN', 'SEK', 'NOK', 'DKK', 'CZK'] as const;
const SYMBOLS: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP' };
// Prefixed dollar signs name their country: "S$1,000" is Singapore, not a bare "$".
export const DOLLARS: Record<string, string> = { S: 'SGD', US: 'USD', A: 'AUD', C: 'CAD', HK: 'HKD', NZ: 'NZD' };

export const cleanAmount = (raw: string): string | null => {
  let v = raw.replace(/\s/g, '').replace(/[.,]+$/, ''); // sentence punctuation, e.g. "Rs.500."
  // Swiss grouping: CHF 1'234.50 (straight or curly apostrophe), only in strict groups of three.
  if (/^\d{1,3}(?:['’]\d{3})+(?:\.\d+)?$/.test(v)) v = v.replace(/['’]/g, '');
  if (!/^(?:[0-9][0-9,.]*|\.[0-9]+)$/.test(v)) return null;
  if (v.startsWith('.')) v = `0${v}`; // "USD .28"
  // "1.234,56" (comma last) is a European decimal, not 1.23456: only the marker-guarded path below reads it.
  if (v.includes('.') && v.includes(',') && v.lastIndexOf(',') > v.lastIndexOf('.')) return null;
  if (v.includes('.') && v.includes(',')) {
    // Only Western (1,234.56) or Indian (1,23,456.78) groups: "1,23.45" is a misread, not 123.45.
    const grouped = normalizeDecimalInput(v);
    if (grouped === null) return null;
    v = grouped;
  } else if (v.includes(',')) {
    // Treat comma as a thousands separator only when every trailing group is 3 digits (or Indian
    // lakh grouping: 1,50,000).
    if (/^\d{1,3}(,\d{3})+$/.test(v) || /^\d{1,2}(,\d{2})+,\d{3}$/.test(v)) v = v.replace(/,/g, '');
    else return null; // locale-decimal comma is intentionally ambiguous.
  }
  return /^\d+(?:\.\d+)?$/.test(v) ? v : null;
};

// Decimal-comma amounts ("8,10", "1.234,56") are read ONLY next to a currency that is written that way and
// is named on the amount itself (€, EUR, CHF, R$, ...). A bare "8,10" stays unread: it could be 810.
const COMMA_CURRENCY: Record<string, string> = { '€': 'EUR', 'R$': 'BRL' };
const COMMA_CODES = ['EUR', 'CHF', 'BRL', 'MXN', 'PLN', 'SEK', 'NOK', 'DKK', 'CZK'];
const COMMA_MARK = `(€|R\\$|\\b(?:${COMMA_CODES.join('|')})\\b)`;
const COMMA_NUM = '(\\d{1,3}(?:\\.\\d{3})+,\\d{2}|\\d+,\\d{2})(?![\\d,])';
export const COMMA_MENTION = new RegExp(`${COMMA_MARK}\\s*${COMMA_NUM}|(?<![\\d.,])${COMMA_NUM}\\s*${COMMA_MARK}`, 'gi');
export const hasCommaMarker = (text: string): boolean => new RegExp(COMMA_MARK, 'i').test(text);
/** "1.234,56" -> "1234.56". Only call for a number already known to sit next to a decimal-comma currency. */
export const cleanCommaAmount = (raw: string): string | null => (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(raw) ? raw.replace(/\./g, '').replace(',', '.') : null);
const markCode = (m: string): string => COMMA_CURRENCY[m.toUpperCase()] ?? m.toUpperCase();

const NUM = "(\\.[0-9]+|[0-9][0-9,.]*(?:['’][0-9]{3})*(?:\\.[0-9]+)?)";
const CODES = ISO_CODES.join('|');
const MENTION = new RegExp(
  `\\b(${CODES})\\s*[:=-]?\\s*${NUM}` + // INR 500
    `|(?<![A-Za-z0-9.])${NUM}\\s*\\b(${CODES})\\b` + // 500 INR; not the tail of "XX7441" or "card 1234"
    `|([₹€£])\\s*${NUM}` + // ₹500
    `|\\bRs\\.?\\s*${NUM}` + // Rs.500
    `|\\b(S|US|A|C|HK|NZ)\\$\\s*${NUM}` + // S$500
    `|\\$\\s*${NUM}` + // $500
    `|¥\\s*${NUM}` + // ¥500 (yen)
    `|(?<![A-Za-z0-9.])${NUM}\\s*円` + // 500円
    `|(?<![A-Za-z0-9.])${NUM}\\s*원` + // 3,500원 (won)
    `|\\bRM\\s*${NUM}`, // RM 23.50 (ringgit)
  'gi',
);

interface Mention extends AmountChoice {
  start: number;
  end: number;
  score: number;
}

// Words that mean "this amount is the thing that was paid" ...
const PAID = /\b(?:spent|charged|charge|purchase[ds]?|paid|pay|payment|debited|debit|sent|withdrawn|withdrawal|transaction|txn|amount|total|bill|order|sale|due)\b/;
const TOTAL = /\b(?:grand total|total|amount due|amount paid|total amount|you paid|paid)\b/;
// ... and words that mean it is something else.
const NOT_PAID = /\b(?:avl|avbl|avb|avail(?:able)?|bal|balance|limit|lmt|o\/s|more than|exceeds?|credit limit|outstanding|cashback|cash back|rewards?|points?|savings?|saved|discount|offer|minimum|min due|earned|remaining)\b/;
const PARTS = /\b(?:subtotal|sub total|tax|vat|gst|tip|gratuity|fee|fees|delivery|shipping)\b/;

function score(before: string, after: string): number {
  const b = before.toLowerCase();
  const a = after.toLowerCase();
  let s = 0;
  const near = b.slice(-28);
  if (NOT_PAID.test(near) || /^\s*(?:is|was)?\s*(?:available|avl|balance|bal)\b/.test(a)) s -= 8;
  if (PARTS.test(near)) s -= 2;
  if (TOTAL.test(near)) s += 4;
  else if (PAID.test(near)) s += 3;
  else if (PAID.test(b)) s += 1;
  if (/^\s*(?:was\s+)?(?:spent|charged|debited|paid|deducted)\b/.test(a)) s += 3;
  if (/^\s*(?:(?:debit|credit)\s+card\s+)?(?:transaction|purchase|payment|charge)\b/.test(a)) s += 3;
  return s;
}

function collect(text: string): Mention[] {
  const found: Omit<Mention, 'score'>[] = [];
  MENTION.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MENTION.exec(text))) {
    let code: string | undefined;
    let raw: string | undefined;
    let assumed = false;
    if (m[1]) [code, raw] = [m[1].toUpperCase(), m[2]];
    else if (m[3]) [code, raw] = [m[4].toUpperCase(), m[3]];
    else if (m[5]) [code, raw] = [SYMBOLS[m[5]], m[6]];
    else if (m[7]) [code, raw] = ['INR', m[7]];
    else if (m[8]) [code, raw] = [DOLLARS[m[8].toUpperCase()], m[9]];
    else if (m[10]) [code, raw, assumed] = ['USD', m[10], true];
    else if (m[11]) [code, raw] = ['JPY', m[11]];
    else if (m[12]) [code, raw] = ['JPY', m[12]];
    else if (m[13]) [code, raw] = ['KRW', m[13]];
    else if (m[14]) [code, raw] = ['MYR', m[14]];
    const amountText = raw ? cleanAmount(raw) : null;
    if (!code || !amountText || !isCurrencyCode(code)) continue;
    // Past the expense limit it is an ID or account number next to a (possibly misread) sign, not a price.
    if (Number(amountText) > MAX_EXPENSE_MAJOR) continue;
    found.push({ amountText, currencyCode: code, ...(assumed && { assumed: true }), start: m.index, end: m.index + m[0].length });
  }
  COMMA_MENTION.lastIndex = 0;
  while ((m = COMMA_MENTION.exec(text))) {
    const code = markCode(m[1] ?? m[4]);
    const amountText = cleanCommaAmount(m[2] ?? m[3]);
    if (!amountText || !isCurrencyCode(code)) continue;
    found.push({ amountText, currencyCode: code, start: m.index, end: m.index + m[0].length });
  }
  found.sort((a, b) => a.start - b.start);
  return found.map((f, i) => {
    const prevEnd = i > 0 ? found[i - 1].end : 0;
    const nextStart = i + 1 < found.length ? found[i + 1].start : text.length;
    const before = text.slice(Math.max(prevEnd, f.start - 48), f.start);
    // Stop at the line end: a label on the next line ("Available balance") belongs to the next amount.
    const after = text.slice(f.end, Math.min(nextStart, f.end + 24)).split('\n')[0];
    return { ...f, score: score(before, after) };
  });
}

const sameAmount = (a: AmountChoice, b: AmountChoice) => a.currencyCode === b.currencyCode && Number(a.amountText) === Number(b.amountText);

export function chooseAmount(text: string): AmountResult {
  const all = collect(text);
  if (all.length === 0) return { confidence: /\bamount\b/i.test(text) ? 'LOW' : 'NONE', alternatives: [] };

  // A balance/limit/reward is never the purchase when something else is on the page.
  const usable = all.filter((x) => x.score > -5);
  if (usable.length === 0) return { confidence: 'NONE', alternatives: [] };

  // A repeated identical amount counts once; keep its best score.
  const distinct: Mention[] = [];
  for (const x of usable) {
    const seen = distinct.find((d) => sameAmount(d, x));
    if (!seen) distinct.push(x);
    else if (x.score > seen.score) seen.score = x.score;
  }
  const ranked = [...distinct].sort((a, b) => b.score - a.score || a.start - b.start);
  const best = ranked[0];
  const alternatives = ranked
    .slice(1)
    .filter((x) => x.score >= best.score - 3)
    .slice(0, 3)
    .map(({ amountText, currencyCode, assumed }): AmountChoice => ({ amountText, currencyCode, ...(assumed && { assumed }) }));

  const base: AmountConfidence = best.assumed ? 'LOW' : 'HIGH';
  // Several comparably likely amounts: still pre-fill the best, but never claim certainty.
  const confidence: AmountConfidence = alternatives.length > 0 && base === 'HIGH' ? 'MEDIUM' : base;
  return {
    amountText: best.amountText,
    currencyCode: best.currencyCode,
    ...(best.assumed && { assumed: true }),
    confidence,
    alternatives,
  };
}
