// Receipt line items (roadmap F2, spec 6.1): item lines with quantities, the subtotal, tax / service charge / tip /
// discount and the total, read from OCR lines for the itemized split (src/domain/itemize.ts). Pure and text-only;
// OCR output is untrusted input, and nothing read here is stored or leaves the phone (decision 5).
//
// A line counts only when it ends in a price printed with the currency's decimals ("18.00", not "18"), which
// keeps table numbers, dates, phone numbers and IDs out. Lines after the total (payment, change) are ignored.
import { currencyExponent } from '../domain/currencies';
import { parseAmountToMinor } from '../domain/money';
import type { RecognizedLine } from './ocr';
import { receiptMerchantLine, totalLine } from './receipt';

export const MAX_RECEIPT_ITEMS = 100;

export type ExtraKind = 'TAX' | 'SERVICE' | 'TIP' | 'DISCOUNT';

export interface ParsedItem {
  name: string;
  quantity: number;
  amountMinor: number; // the line's total, quantity already applied
}

export interface ParsedExtra {
  kind: ExtraKind;
  label: string;
  amountMinor: number; // negative for a discount
}

export interface ParsedReceipt {
  merchant?: string;
  items: ParsedItem[];
  extras: ParsedExtra[];
  subtotalMinor?: number;
  totalMinor?: number;
  // The printed total minus items and extras (0 without a total); non-zero means "review the numbers".
  mismatchMinor: number;
  // The printed subtotal minus the items (0 without a subtotal): an item line was missed or misread.
  subtotalMismatchMinor: number;
}

const SUBTOTAL = /^\W*sub\s*-?\s*total\b/i;
const TIP = /\b(?:tip|gratuity)\b/i;
const SERVICE = /\b(?:service\s*(?:charge|chg|fee)|svc\.?(?:\s*(?:charge|chg))?)\b/i;
const TAX = /\b(?:tax|vat|gst|cgst|sgst|igst|utgst|cess|hst|pst)\b/i;
const DISCOUNT = /\b(?:discount|disc\.?|savings?|coupon|promo|offer)\b/i;
// Lines with a price that are neither items nor charges.
const SKIP = /\b(?:total|change|cash|tendered|card|visa|mastercard|amex|rupay|upi|balance|paid|round(?:ing|ed)?\s*off|points?|items?\s*sold|amount)\b/i;

// The price at the end of a line: an optional minus or bracket, currency sign or code, the number with the
// currency's decimals, then an optional one-letter tax flag ("4.99 F").
function priceAtEnd(exp: number): RegExp {
  const num = exp > 0 ? `\\d[\\d,]*\\.\\d{${exp}}` : '\\d[\\d,]*';
  return new RegExp(`(?:^|\\s)(-|\\()?\\s*(?:[₹$€£¥]|Rs\\.?|[A-Z]{3})?\\s*(-)?(${num})\\)?(?:\\s+[A-Z])?\\s*$`);
}

// "2 x Beer", "Beer x2", "Masala Dosa 2 90.00" (quantity then unit rate) → name and quantity.
function nameAndQuantity(rest: string, amountMinor: number, currencyCode: string, exp: number): { name: string; quantity: number } {
  let s = rest.trim();
  const rate = new RegExp(`\\s(\\d{1,3})\\s+[₹$€£]?\\s*(\\d[\\d,]*${exp > 0 ? `\\.\\d{${exp}}` : ''})$`).exec(s);
  if (rate) {
    const unit = parseAmountToMinor(rate[2], currencyCode);
    if (unit.ok && unit.value * Number(rate[1]) === amountMinor) {
      return { name: s.slice(0, rate.index).trim(), quantity: Number(rate[1]) };
    }
  }
  let quantity = 1;
  const lead = /^(\d{1,3})\s*[x×@*]?\s+(?=\D)/i.exec(s);
  const tail = /\s+(?:[x×]\s?(\d{1,3})|(\d{1,3})\s?[x×]|qty\s*:?\s*(\d{1,3}))$/i.exec(s);
  if (lead) {
    quantity = Number(lead[1]);
    s = s.slice(lead[0].length);
  } else if (tail) {
    quantity = Number(tail[1] ?? tail[2] ?? tail[3]);
    s = s.slice(0, tail.index);
  }
  return { name: s.replace(/[\s.:·-]+$/, '').trim(), quantity: quantity > 0 ? quantity : 1 };
}

export function parseReceiptItems(lines: readonly string[], currencyCode: string): ParsedReceipt | null {
  const exp = currencyExponent(currencyCode);
  const price = priceAtEnd(exp);
  const items: ParsedItem[] = [];
  const extras: ParsedExtra[] = [];
  let subtotalMinor: number | undefined;
  let totalMinor: number | undefined;

  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    const m = price.exec(line);
    if (!m) continue;
    const parsed = parseAmountToMinor(m[3], currencyCode);
    if (!parsed.ok) continue;
    const negative = Boolean(m[1] || m[2]);
    const label = line.slice(0, m.index).replace(/[\s:]+$/, '').trim();
    if (totalLine(line)) {
      totalMinor = parsed.value;
      break;
    }
    if (SUBTOTAL.test(line)) subtotalMinor ??= parsed.value;
    else if (TIP.test(label)) extras.push({ kind: 'TIP', label, amountMinor: parsed.value });
    else if (SERVICE.test(label)) extras.push({ kind: 'SERVICE', label, amountMinor: parsed.value });
    else if (TAX.test(label)) extras.push({ kind: 'TAX', label, amountMinor: parsed.value });
    else if (DISCOUNT.test(label)) extras.push({ kind: 'DISCOUNT', label, amountMinor: -parsed.value });
    else if (!negative && !SKIP.test(label) && /[\p{L}]{2}/u.test(label) && items.length < MAX_RECEIPT_ITEMS) {
      const { name, quantity } = nameAndQuantity(label, parsed.value, currencyCode, exp);
      if (/[\p{L}]{2}/u.test(name)) items.push({ name, quantity, amountMinor: parsed.value });
    }
  }
  if (items.length === 0) return null;

  const itemsMinor = items.reduce((s, i) => s + i.amountMinor, 0);
  const extrasMinor = extras.reduce((s, x) => s + x.amountMinor, 0);
  return {
    merchant: receiptMerchantLine(lines),
    items,
    extras,
    subtotalMinor,
    totalMinor,
    mismatchMinor: totalMinor === undefined ? 0 : totalMinor - itemsMinor - extrasMinor,
    subtotalMismatchMinor: subtotalMinor === undefined ? 0 : subtotalMinor - itemsMinor,
  };
}

// iOS layout (Apple Vision) can return a name and its price as separate lines; join the pieces that sit on one
// visual row (vertical centres within half a line height), left to right. Android has no layout and needs nothing.
export function mergeLayoutRows(layout: readonly RecognizedLine[]): string[] {
  const rows: { centre: number; height: number; parts: RecognizedLine[] }[] = [];
  for (const l of layout) {
    const centre = l.top + l.height / 2;
    const row = rows.find((r) => Math.abs(r.centre - centre) < Math.max(r.height, l.height) / 2);
    if (row) row.parts.push(l);
    else rows.push({ centre, height: l.height, parts: [l] });
  }
  return rows
    .sort((a, b) => a.centre - b.centre)
    .map((r) => r.parts.sort((a, b) => a.left - b.left).map((p) => p.text.trim()).join('  '));
}
