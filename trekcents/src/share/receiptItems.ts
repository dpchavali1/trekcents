// Receipt line items (roadmap F2, spec 6.1): item lines with quantities, the subtotal, tax / service charge / tip /
// discount and the total, read from OCR lines for the itemized split (src/domain/itemize.ts). Pure and text-only;
// OCR output is untrusted input, and nothing read here is stored or leaves the phone (decision 5).
//
// A line counts only when it ends in a price printed with the currency's decimals ("18.00", not "18"), which
// keeps table numbers, dates, phone numbers and IDs out. Lines after the total (payment, change) are ignored.
import { currencyExponent } from '../domain/currencies';
import { parseAmountToMinor } from '../domain/money';
import { cleanAmount, cleanCommaAmount, hasCommaMarker } from './amounts';
import { finalTotalRow, receiptMerchantLine, totalLine } from './receipt';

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
// A grocery item sold by weight or count prints its name on one line and the price on the next, after the weight
// or count and the unit rate: "BANANAS 000000040110 F" then "4.75 lb. @ 1.00 lb. / 0.38 1.81 O". OCR often reads
// "lb" as "1b". Such a line takes its name from the line above.
const UNIT_LINE = /^\d+(?:[.,]\d+)?\s*(?:(?:lbs?|1bs?|kgs?|g|gm|oz|ea)\b\.?\s*)?@|^\d+(?:[.,]\d+)?\s*(?:lbs?|1bs?|kgs?|oz)\b/i;
// A product code (a barcode number, often followed by its tax flag) printed after the name.
const PRODUCT_CODE = /\s+\d{6,14}(?:\s+[A-Z])?(?=\s|$)/g;

// The price at the end of a line: an optional minus or bracket, currency sign or code, the number with the
// currency's decimals, then an optional one-letter tax flag ("4.99 F"; an "O" flag often reads as "0"). Swiss apostrophe groups (1’234.50)
// always; decimal commas (8,10 / 1.234,56) only when `eu`, the same rule sharing and the bill checker use.
function priceAtEnd(exp: number, eu: boolean): RegExp {
  const dec = exp > 0 ? `\\.\\d{${exp}}` : '';
  const comma = eu && exp === 2 ? '\\d{1,3}(?:\\.\\d{3})+,\\d{2}|\\d+,\\d{2}|' : '';
  const num = `${comma}\\d{1,3}(?:['’]\\d{3})+${dec}|\\d[\\d,]*${dec}`;
  // A three-letter code is a currency unless it is a charge label printed in capitals ("VAT 34.50").
  return new RegExp(`(?:^|\\s)(-|\\()?\\s*(?:[₹€£¥]|(?:S|US|A|C|HK|NZ)?\\$|Rs\\.?|(?!(?:VAT|GST|TAX|HST|PST|TIP)\\b)[A-Z]{3})?\\s*(-)?(${num})\\)?(?:\\s+[A-Z0])?\\s*$`);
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
  const eu = hasCommaMarker(lines.join('\n'));
  const price = priceAtEnd(exp, eu);
  const items: ParsedItem[] = [];
  const extras: ParsedExtra[] = [];
  let subtotalMinor: number | undefined;
  let totalMinor: number | undefined;

  const text = lines.map((raw) => raw.replace(/\s+/g, ' ').trim());
  // The same final total sharing reads. Intermediate totals before it are skipped, so a tip or fee printed
  // between "Total" and "Total including tip" is still counted; nothing after the final total is.
  const finalRow = finalTotalRow(text);
  // The row just above, when it is a name with no price: the name for a weight or count line.
  let nameAbove: string | null = null;
  for (const [row, line] of text.entries()) {
    if (finalRow >= 0 && row > finalRow) break;
    const above = nameAbove;
    nameAbove = null;
    const m = price.exec(line);
    if (!m) {
      const name = line.replace(PRODUCT_CODE, '').trim();
      if (/[\p{L}]{2}/u.test(name) && !SKIP.test(name) && !totalLine(line) && !UNIT_LINE.test(line)) nameAbove = name;
      continue;
    }
    const amountText = eu && /,\d{2}$/.test(m[3]) ? cleanCommaAmount(m[3]) : cleanAmount(m[3]);
    const parsed = amountText ? parseAmountToMinor(amountText, currencyCode) : null;
    if (!parsed?.ok) continue;
    const negative = Boolean(m[1] || m[2]);
    const label = line.slice(0, m.index).replace(/[\s:]+$/, '').trim();
    if (row === finalRow) {
      totalMinor = parsed.value;
      break;
    }
    if (totalLine(line)) continue;
    if (SUBTOTAL.test(line)) subtotalMinor ??= parsed.value;
    // A printed minus on a tax, service or tip line ("Tax -5.00", an exemption or refund) lowers the bill.
    // Keep that sign: record it as a reduction, never as a positive charge.
    else if (negative && (TIP.test(label) || SERVICE.test(label) || TAX.test(label))) extras.push({ kind: 'DISCOUNT', label, amountMinor: -parsed.value });
    else if (TIP.test(label)) extras.push({ kind: 'TIP', label, amountMinor: parsed.value });
    else if (SERVICE.test(label)) extras.push({ kind: 'SERVICE', label, amountMinor: parsed.value });
    else if (TAX.test(label)) extras.push({ kind: 'TAX', label, amountMinor: parsed.value });
    else if (DISCOUNT.test(label)) extras.push({ kind: 'DISCOUNT', label, amountMinor: -parsed.value });
    else if (!negative && above && UNIT_LINE.test(label) && items.length < MAX_RECEIPT_ITEMS) {
      items.push({ name: above, quantity: 1, amountMinor: parsed.value });
    } else if (!negative && !SKIP.test(label) && /[\p{L}]{2}/u.test(label) && items.length < MAX_RECEIPT_ITEMS) {
      const { name, quantity } = nameAndQuantity(label.replace(PRODUCT_CODE, ''), parsed.value, currencyCode, exp);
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

export { mergeLayoutRows } from './rows';
