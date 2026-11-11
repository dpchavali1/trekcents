// Picks the bill total out of OCR lines so the expense form can warn when the typed amount differs.
// Pure: no React or native imports, so web and mobile share it. A missed warning is acceptable;
// a wrong one erodes trust, so anything without a total label returns null.
import { cleanAmount, hasCommaMarker, ISO_CODES } from '../share/amounts';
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
// A line that is only a figure, with its currency before or after it ("43.20", "₹1,250.00", "43,20 €",
// "EUR 43.20"): how a right-aligned amount column reads.
const CUR = `(?:[₹€£$¥]|Rs\\.?|\\b(?:${ISO_CODES.join('|')})\\b)`;
const AMOUNT_ONLY = new RegExp(`^(?:${CUR}\\s*)*\\d[\\d,.'’]*(?:\\s*${CUR})*$`, 'i');
// A label with no figure of its own ("GST (18% on 100.00)" still counts: its figure is not at the end).
const isLabel = (l: string) => /\p{L}/u.test(l) && !/\d\s*$/.test(l) && !AMOUNT_ONLY.test(l);

/**
 * The figure for a label printed alone, or null. OCR often reads a totals table as the label column, then the
 * amount column ("Subtotal / Tax / Total / 40.00 / 3.20 / 43.20"), so the label pairs with the figure in its own
 * row of that column, not the first figure after it. When the column has fewer figures than there are labels,
 * they line up from the bottom (a heading above the labels has no figure).
 */
function columnAmount(text: readonly string[], row: number): string | null {
  let s = row;
  while (s > 0 && isLabel(text[s - 1])) s--;
  let e = row;
  while (e + 1 < text.length && isLabel(text[e + 1])) e++;
  let k = 0;
  while (e + 1 + k < text.length && AMOUNT_ONLY.test(text[e + 1 + k])) k++;
  const at = k >= e - s + 1 ? row - s : row - (e - k + 1);
  return at >= 0 && at < k ? text[e + 1 + at] : null;
}

/**
 * How strongly a line is labelled as the payable total: 12 final-payable, 10 strong, 6 plain "Total", 0 for none.
 * A part of the bill or money handed over ("Total items", "Total savings", "Total tax") is 0.
 */
function labelScore(line: string): number {
  if (!line || CARD_LINE.test(line)) return 0;
  // A final-payable label ("Total including tip", "Grand Total (incl. tax)") outranks every other total and
  // may name the tip or tax it includes; sharing and itemization read the same line (see finalTotalRow).
  const final = FINAL.test(line);
  if (final ? NOT_IN_FINAL.test(line.replace(FINAL, '')) : NOT_TOTAL.test(line)) return 0;
  return final ? 12 : STRONG.test(line) ? 10 : PLAIN.test(line) ? 6 : 0;
}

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
    const score = labelScore(line);
    if (score === 0) return;
    let amounts = amountsIn(line, eu);
    // The label sat alone on its line; its figure is in the amount column read after the labels.
    if (amounts.length === 0 && NEXT_LINE_LABEL.test(line)) {
      const figure = columnAmount(text, row);
      if (figure) amounts = amountsIn(figure, eu);
    }
    // The last figure on a label line is the total ("Total 3 items 84.20" is excluded above).
    const last = amounts[amounts.length - 1];
    if (last) consider(score, row, last);
  });

  const found = best as { score: number; minor: number } | null;
  if (!found) {
    const sum = columnTotalOf(text, currencyCode, eu);
    return sum === null ? null : { amountMinor: sum, confidence: 'MEDIUM' };
  }
  return { amountMinor: found.minor, confidence: found.score >= 10 ? 'HIGH' : 'MEDIUM' };
}

const columnTotalOf = (text: readonly string[], currencyCode: string, eu: boolean) =>
  text.some((l) => labelScore(l) > 0) ? columnSumTotal(text, currencyCode, eu) : null;

/**
 * The bill total from a totals column read apart from its labels (see columnSumTotal), in minor units, or null.
 * Sharing uses it when no line pairs a total label with its figure, so share and scan read such a bill alike.
 */
export function columnReceiptTotal(lines: readonly string[], currencyCode: string): number | null {
  const text = lines.map((l) => repairOcrText(l).trim());
  return columnTotalOf(text, currencyCode, hasCommaMarker(text.join('\n')));
}

/**
 * A totals column OCR read apart from its labels ("20,338.14 / 3,660.87 / 23,999.01"): in a run of three or more
 * bare figures, the largest is among the last two and is the sum of two others (subtotal + tax). The last such
 * run wins. Only called when no labelled total was found and the bill has a payable-total label somewhere
 * ("Total items" or "Total tax" alone does not count).
 */
function columnSumTotal(text: readonly string[], currencyCode: string, eu: boolean): number | null {
  let found: number | null = null;
  for (let i = 0; i < text.length; ) {
    let j = i;
    const vals: number[] = [];
    while (j < text.length && AMOUNT_ONLY.test(text[j])) {
      const a = amountsIn(text[j], eu)[0];
      const p = a ? parseAmountToMinor(a, currencyCode) : null;
      if (!p?.ok) break;
      vals.push(p.value);
      j++;
    }
    if (vals.length >= 3) {
      const max = Math.max(...vals);
      const tail = vals.slice(-2).includes(max);
      const parts = vals.filter((v) => v < max);
      const adds = parts.some((a, x) => parts.some((b, y) => x !== y && Math.abs(a + b - max) <= 1));
      if (tail && adds) found = max;
    }
    i = j > i ? j : i + 1;
  }
  return found;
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
