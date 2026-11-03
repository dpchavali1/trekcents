// Picks the bill total out of OCR lines so the expense form can warn when the typed amount differs.
// Pure: no React or native imports, so web and mobile share it. A missed warning is acceptable;
// a wrong one erodes trust, so anything without a total label returns null.
import { cleanAmount, hasCommaMarker } from '../share/amounts';
import { repairOcrText } from '../share/ocr';
import { FINAL, lastCommaAmount } from '../share/receipt';
import { parseAmountToMinor } from './money';

export interface ReceiptTotal {
  amountMinor: number;
  confidence: 'HIGH' | 'MEDIUM';
}

const STRONG = /\b(?:grand\s*total|total\s*due|amount\s*due|balance\s*due|amount\s*payable|total\s*payable|net\s*payable|total\s*amount|amount\s*to\s*pay)\b/i;
const PLAIN = /\btotal\b/i;
// Lines whose amount is a part of the bill, or money handed over, never the total.
const NOT_TOTAL = /\b(?:sub\s*-?\s*total|tax(?:es)?|vat|gst|cgst|sgst|tip|gratuity|change|cash|tendered|discount|savings?|items?|qty|quantity|points?|round(?:ing)?)\b/i;
// After a final-payable label, the words that still mean "not the total" ("Grand Total 3 items 84.20").
const NOT_IN_FINAL = /\b(?:change|cash|tendered|discount|savings?|items?|qty|quantity|points?)\b/i;
// Card-slip lines carry long digit runs (card number, AID, auth/trace codes) that are never money.
const CARD_LINE = /\b(?:aid|auth(?:orization)?|approval|card|acct|account|trace|terminal|tid|mid|rrn|ref(?:erence)?|invoice|batch)\b|[x*•#]{3,}\s*\d{2,}|\b\d{4}[\s-]\d{4}[\s-]\d{4}/i;

// A complete amount token, optionally behind a currency symbol. Group-separated or plain digits, any
// number of decimals: the currency's exponent decides later whether they are valid. The boundaries stop a
// match from starting or ending inside a longer number, so "12.345" is never read as "12" and "345".
// Swiss apostrophe groups (1’234.50) are part of the token.
const AMOUNT = /(?:[₹€£$]|Rs\.?)?\s*(?<!\d|\d[.,'’])(\d[\d,]*(?:['’]\d{3})*(?:\.\d+)?)(?![.,'’]?\d)/g;

// `eu`: the receipt names a decimal-comma currency, so "8,10" is 8.10, read the same way sharing reads it.
function amountsIn(line: string, eu: boolean): string[] {
  const comma = eu ? lastCommaAmount(line) : null;
  if (comma) return [comma];
  const out: string[] = [];
  for (const m of line.matchAll(AMOUNT)) {
    const whole = m[1].split('.')[0].replace(/[,'’]/g, '');
    // Long or zero-padded runs are identifiers; no real bill total has 9+ digits before the point.
    if (whole.length > 8 || (whole.length > 1 && whole.startsWith('0'))) continue;
    const v = cleanAmount(m[1]);
    if (v) out.push(v);
  }
  return out;
}

const NEXT_LINE_LABEL = /(?:total|due|payable|amount)\s*[:\-]?\s*$/i;

export function findReceiptTotal(lines: readonly string[], currencyCode: string): ReceiptTotal | null {
  const text = lines.map((l) => repairOcrText(l).trim());
  const eu = hasCommaMarker(text.join('\n'));
  let best: { score: number; row: number; minor: number } | null = null;

  const consider = (score: number, row: number, amountText: string) => {
    const parsed = parseAmountToMinor(amountText, currencyCode);
    if (!parsed.ok) return;
    const c = { score, row, minor: parsed.value };
    // Higher score wins; then lower on the page; then the larger value.
    if (!best || c.score > best.score || (c.score === best.score && (c.row > best.row || (c.row === best.row && c.minor > best.minor)))) best = c;
  };

  text.forEach((line, row) => {
    if (!line || CARD_LINE.test(line)) return;
    // A final-payable label ("Total including tip", "Grand Total (incl. tax)") outranks every other total and
    // may name the tip or tax it includes; sharing and itemization read the same line (see finalTotalRow).
    const final = FINAL.test(line);
    if (final ? NOT_IN_FINAL.test(line.replace(FINAL, '')) : NOT_TOTAL.test(line)) return;
    const score = final ? 12 : STRONG.test(line) ? 10 : PLAIN.test(line) ? 6 : 0;
    if (score === 0) return;
    let amounts = amountsIn(line, eu);
    // The label sat alone on its line and the figure is on the next one.
    if (amounts.length === 0 && NEXT_LINE_LABEL.test(line) && row + 1 < text.length && !NOT_TOTAL.test(text[row + 1]) && !CARD_LINE.test(text[row + 1])) {
      amounts = amountsIn(text[row + 1], eu);
    }
    // The last figure on a label line is the total ("Total 3 items 84.20" is excluded above).
    const last = amounts[amounts.length - 1];
    if (last) consider(score, row, last);
  });

  const found = best as { score: number; minor: number } | null;
  if (!found) return null;
  return { amountMinor: found.minor, confidence: found.score >= 10 ? 'HIGH' : 'MEDIUM' };
}

/** True when the two amounts differ but use the same digits with exactly two swapped (48.20 vs 84.20). */
export function looksTransposed(typedMinor: number, receiptMinor: number): boolean {
  if (typedMinor === receiptMinor) return false;
  const a = String(typedMinor);
  const b = String(receiptMinor);
  if (a.length !== b.length) return false;
  let diffs = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diffs++;
  return diffs === 2 && [...a].sort().join('') === [...b].sort().join('');
}
