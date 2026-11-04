// Receipt mode: a photographed or pasted till receipt lists many amounts (items, subtotal, tax, tip).
// The expense is the Total line; the merchant is the store header at the top. Pure and text-only.
import { isCurrencyCode } from '../domain/currencies';
import { cleanAmount, cleanCommaAmount, DOLLARS, hasCommaMarker, ISO_CODES } from './amounts';

// Lines that are the amount to pay. "Total savings", "total tendered" and similar are not.
const NOT_TOTAL = /\b(?:savings?|saved|discount|tendered|items?|qty|quantity|points?|tax|tip|rewards?|cashback)\b/i;
const GRAND = /^(?:grand\s+total|total(?:\s+(?:amount|due|paid|sale|charge|usd|inr|eur|gbp))?|order\s+total|amount\s+(?:due|paid)|total\s+due|balance\s+due|amount\s+to\s+pay|bill\s+total|to\s+pay|net\s+(?:amount|payable)|amount\s+payable|total\s+(?:fare|price|charged|payable|payment)|total\s+(?:with|incl\.?|including)\s+tip)\b/i;
// Balance due on a receipt is the total only if it is not the tail of a card/account statement.
const SOFT = /^(?:amount\s+due|balance\s+due|total\s+due)\b/i;
const CUES = [/\bsub\s?-?total\b/i, /\b(?:sales\s+)?tax\w*|\bvat\b|\b[cs]?i?gst\b|\btva\b|\bmwst\b/i, /\b(?:delivery|platform|packaging|service)\s+(?:fee|charge)s?\b/i, /\b(?:tip|gratuity)\b/i, /\bchange(?:\s+due)?\b/i, /\bthank\s+you\b/i, /\b(?:cashier|server|items?\s+sold|receipt|invoice|order\s*#|table)\b/i];

// A whole number only: never starting or ending inside a longer one ("12’34.50" is not 34.50 or 12).
const MONEY_TOKEN = /(?<![\w.,'’])[0-9][0-9,]*(?:['’][0-9]{3})*(?:\.\d{1,3})?(?![\w]|[.,'’]\d)/g;

const COMMA_TOKEN = /(?<![\w.,])(?:\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})(?![\w,])/g;

/** The last decimal-comma amount on a line ("1.234,56" -> "1234.56"). Only for a receipt with a comma marker. */
export function lastCommaAmount(line: string): string | null {
  const c = line.match(COMMA_TOKEN);
  return c ? cleanCommaAmount(c[c.length - 1]) : null;
}

// `eu`: the receipt names a decimal-comma currency (€, CHF, R$ ...), so "8,10" is read as 8.10.
function lastMoney(line: string, eu = false): string | null {
  if (eu) {
    const v = lastCommaAmount(line);
    if (v) return v;
  }
  const found = line.match(MONEY_TOKEN) ?? [];
  for (let i = found.length - 1; i >= 0; i--) {
    const v = cleanAmount(found[i]);
    if (v) return v;
  }
  return null;
}

// A tax component's own total ("Total VAT", "Total CGST"), often printed after the payable total as a summary.
// "Total incl. VAT" is still the bill total.
const TAX_TOTAL = /^total\s+(?:sales\s+)?(?:tax(?:es)?|vat|gst|cgst|sgst|igst|utgst|cess|hst|pst|qst)\b/i;

export const totalLine = (l: string) => FINAL.test(l) || GRAND.test(l) && !(NOT_TOTAL.test(l.replace(GRAND, '')) || /^total\s+(?:savings?|saved)/i.test(l) || TAX_TOTAL.test(l));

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
// or tip). The last of these wins. Shared with the bill checker so both read the same line.
export const FINAL = /^(?:grand\s+total|total\s+(?:with|incl\.?|including)\s+tip|to\s+pay|net\s+payable|amount\s+payable|total\s+payable)\b/i;
// Money handed over, printed after the total: "Amount paid 100.00 / Change 20.00". A last resort only.
const TENDER = /^(?:amount|total)\s+paid\b/i;

/**
 * The row holding the bill's final total, or -1. The last final-payable line wins; otherwise the last plain
 * total, so a total re-printed after a fee or tip beats the intermediate one. "Balance due" and tendered
 * rows count only when nothing else does. Sharing, the bill checker and itemization all follow this order.
 */
export function finalTotalRow(lines: readonly string[]): number {
  const eu = hasCommaMarker(lines.join('\n'));
  const rows: number[] = [];
  lines.forEach((l, i) => {
    const v = totalLine(l) ? lastMoney(l, eu) : null;
    if (v !== null && Number(v) > 0) rows.unshift(i); // last row first
  });
  const plain = (i: number) => !SOFT.test(lines[i]) && !TENDER.test(lines[i]);
  return rows.find((i) => FINAL.test(lines[i])) ?? rows.find(plain) ?? rows.find((i) => !TENDER.test(lines[i])) ?? rows[0] ?? -1;
}

// Parts of a bill (subtotal, tax, fees, tip): when one is printed, the bill's total is printed too.
const BILL_PARTS = CUES.slice(0, 4);

/**
 * True when the text shows parts of a bill but no total: an OCR read that stopped short (the total is lower
 * on the page or was missed). Callers retry the read in bands rather than accept the subtotal as the bill.
 */
export function billMissingTotal(lines: readonly string[]): boolean {
  const text = lines.map((l) => l.trim()).filter(Boolean);
  return text.some((l) => BILL_PARTS.some((c) => c.test(l))) && finalTotalRow(text) < 0;
}

export function receiptTotal(lines: readonly string[]): string | null {
  const row = finalTotalRow(lines);
  return row < 0 ? null : lastMoney(lines[row], hasCommaMarker(lines.join('\n')));
}

const SYM: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP' };
// The currency a receipt is printed in: the most frequent symbol or code on it. "$" alone is not assumed
// here; the caller marks it as assumed, same as everywhere else.
export function receiptCurrency(text: string): { code: string; assumed: boolean } | null {
  const counts = new Map<string, number>();
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const m of text.matchAll(new RegExp(`\\b(${ISO_CODES.join('|')})\\b|([₹€£])|\\bRs\\.?(?=\\s*\\d)|(R\\$)|\\b(${Object.keys(DOLLARS).join('|')})\\$|(\\$)|(¥|円)|(원)|(\\bRM(?=\\s*\\d))`, 'gi'))) {
    if (m[1]) bump(m[1].toUpperCase());
    else if (m[2]) bump(SYM[m[2]]);
    else if (m[3]) bump('BRL');
    else if (m[4]) bump(DOLLARS[m[4].toUpperCase()]);
    else if (m[5]) bump('$');
    else if (m[6]) bump('JPY');
    else if (m[7]) bump('KRW');
    else if (m[8]) bump('MYR');
    else bump('INR');
  }
  // "S$9.00" names its dollar; bare "$" signs on the same receipt are that dollar too, unless two are named.
  const named = Object.values(DOLLARS).filter((c) => counts.has(c));
  if (counts.has('$') && named.length === 1) {
    counts.set(named[0], (counts.get(named[0]) ?? 0) + (counts.get('$') ?? 0));
    counts.delete('$');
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
