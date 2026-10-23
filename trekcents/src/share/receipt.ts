// Receipt mode: a photographed or pasted till receipt lists many amounts (items, subtotal, tax, tip).
// The expense is the Total line; the merchant is the store header at the top. Pure and text-only.
import { isCurrencyCode } from '../domain/currencies';
import { cleanAmount, cleanCommaAmount, hasCommaMarker, ISO_CODES } from './amounts';

// Lines that are the amount to pay. "Total savings", "total tendered" and similar are not.
const NOT_TOTAL = /\b(?:savings?|saved|discount|tendered|items?|qty|quantity|points?|tax|tip|rewards?|cashback)\b/i;
const GRAND = /^(?:grand\s+total|total(?:\s+(?:amount|due|paid|sale|charge|usd|inr|eur|gbp))?|order\s+total|amount\s+(?:due|paid)|total\s+due|balance\s+due|amount\s+to\s+pay|bill\s+total|to\s+pay|net\s+(?:amount|payable)|amount\s+payable|total\s+(?:fare|price|charged|payable|payment)|total\s+(?:with|incl\.?|including)\s+tip)\b/i;
// Balance due on a receipt is the total only if it is not the tail of a card/account statement.
const SOFT = /^(?:amount\s+due|balance\s+due|total\s+due)\b/i;
const CUES = [/\bsub\s?-?total\b/i, /\b(?:sales\s+)?tax\w*|\bvat\b|\b[cs]?i?gst\b|\btva\b|\bmwst\b/i, /\b(?:delivery|platform|packaging|service)\s+(?:fee|charge)s?\b/i, /\b(?:tip|gratuity)\b/i, /\bchange(?:\s+due)?\b/i, /\bthank\s+you\b/i, /\b(?:cashier|server|items?\s+sold|receipt|invoice|order\s*#|table)\b/i];

const MONEY_TOKEN = /(?<![\w.])[0-9][0-9,]*(?:['’][0-9]{3})*(?:\.\d{1,3})?(?![\w])/g;

const COMMA_TOKEN = /(?<![\w.,])(?:\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})(?![\w,])/g;

// `eu`: the receipt names a decimal-comma currency (€, CHF, R$ ...), so "8,10" is read as 8.10.
function lastMoney(line: string, eu = false): string | null {
  if (eu) {
    const c = line.match(COMMA_TOKEN);
    const v = c ? cleanCommaAmount(c[c.length - 1]) : null;
    if (v) return v;
  }
  const found = line.match(MONEY_TOKEN) ?? [];
  for (let i = found.length - 1; i >= 0; i--) {
    const v = cleanAmount(found[i]);
    if (v) return v;
  }
  return null;
}

export const totalLine = (l: string) => FINAL.test(l) || GRAND.test(l) && !(NOT_TOTAL.test(l.replace(GRAND, '')) || /^total\s+(?:savings?|saved)/i.test(l));

export function looksLikeReceipt(lines: readonly string[]): boolean {
  if (lines.length < 4) return false;
  const body = lines.join('\n');
  const eu = hasCommaMarker(body);
  const hasTotal = lines.some((l) => totalLine(l) && lastMoney(l, eu) !== null);
  if (!hasTotal) return false;
  const cues = CUES.filter((c) => c.test(body)).length;
  // "Balance due" alone could be a statement; it needs a stronger receipt signal.
  const onlySoft = lines.filter((l) => totalLine(l) && lastMoney(l, eu) !== null).every((l) => SOFT.test(l));
  return cues >= (onlySoft ? 2 : 1);
}

// Lines that are the final amount even when an earlier "Total" / "Bill total" is a partial one (before fees
// or tip). The last of these wins.
const FINAL = /^(?:grand\s+total|total\s+(?:with|incl\.?|including)\s+tip|to\s+pay|net\s+payable|amount\s+payable|total\s+payable)\b/i;

export function receiptTotal(lines: readonly string[]): string | null {
  const eu = hasCommaMarker(lines.join('\n'));
  const totals = lines.filter((l) => totalLine(l));
  const final = totals.filter((l) => FINAL.test(l)).reverse();
  const last = final.map((l) => lastMoney(l, eu)).find((v) => v !== null && Number(v) > 0);
  if (last) return last;
  const pick = (list: string[]) => {
    for (const l of list) {
      const v = lastMoney(l, eu);
      if (v !== null && Number(v) > 0) return v;
    }
    return null;
  };
  return pick(totals.filter((l) => !SOFT.test(l))) ?? pick(totals);
}

const SYM: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP' };
// The currency a receipt is printed in: the most frequent symbol or code on it. "$" alone is not assumed
// here; the caller marks it as assumed, same as everywhere else.
export function receiptCurrency(text: string): { code: string; assumed: boolean } | null {
  const counts = new Map<string, number>();
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const m of text.matchAll(new RegExp(`\\b(${ISO_CODES.join('|')})\\b|([₹€£])|\\bRs\\.?(?=\\s*\\d)|(R\\$)|(\\$)|(¥|円)|(원)|(\\bRM(?=\\s*\\d))`, 'gi'))) {
    if (m[1]) bump(m[1].toUpperCase());
    else if (m[2]) bump(SYM[m[2]]);
    else if (m[3]) bump('BRL');
    else if (m[4]) bump('$');
    else if (m[5]) bump('JPY');
    else if (m[6]) bump('KRW');
    else if (m[7]) bump('MYR');
    else bump('INR');
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0]?.[0];
  if (!top) return null;
  if (top === '$') return { code: 'USD', assumed: true };
  return isCurrencyCode(top) ? { code: top, assumed: false } : null;
}

const NOT_HEADER = [
  /\b(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|drive|dr\.?|lane|ln\.?|highway|hwy\.?|suite|ste\.?|floor|plaza|nagar|marg|sector)\b.*\d|\d.*\b(?:street|st\.?|avenue|ave\.?|road|rd\.?|boulevard|blvd\.?|drive|dr\.?|lane|ln\.?|highway|hwy\.?|suite|ste\.?|nagar|marg|sector)\b/i,
  /\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\+\d[\d\s-]{8,}/, // phone
  /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b|\b\d{6}\b/, // US ZIP / Indian PIN
  /www\.|https?:|\.com\b|@/i,
  /^(?:tel|ph|phone|fax|gstin|gst|vat|tax id|store|reg|cin|order|table|server|cashier|check|guest|receipt|invoice|bill|date|time|welcome|thank|customer|copy)\b/i,
  /\d{1,2}:\d{2}/, // times
  /\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/, // numeric dates
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i,
  /^[\W\d]/, // starts with a digit or symbol
  /^[\W_]*$/,
];

// The store name: the first of the top few lines that is not an address, phone, date or label.
export function receiptMerchantLine(lines: readonly string[]): string | undefined {
  for (const l of lines.slice(0, 7)) {
    if (!/[A-Za-zऀ-෿]{2}/.test(l) || l.length > 50) continue;
    if (NOT_HEADER.some((r) => r.test(l))) continue;
    return l;
  }
  return undefined;
}
