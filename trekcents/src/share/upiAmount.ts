// Reads the amount from a UPI app's single-payment detail screen (PhonePe, Paytm, BHIM) as text recognized from an
// image. These screens print the amount twice: on the payee row under "Paid to" and on the account row under
// "Debited from". On-device OCR reads the rupee sign unreliably. Seen on one phone for one PhonePe design:
// "₹4,600", "F4,600", "74,600" (sign read as the digit 7), and "102" (sign dropped). So no single read can be
// trusted on its own. Each read is expanded into the values it could stand for, and those are checked against
// two facts:
//   1. UPI apps format rupees with Indian grouping: 1,000 and up always carry commas. A bare "7102" is not
//      a printed amount; "₹102" read as "7102" is.
//   2. Both rows show the same amount. A value the two reads agree on is the amount.
// Transaction IDs, UTRs, UPI IDs and masked account numbers are never read as amounts.
import type { AmountChoice, AmountResult } from './amounts';
import { cleanAmount } from './amounts';
import { MAX_EXPENSE_MAJOR } from '../domain/money';

const PAYEE_ANCHOR = /^(?:paid|sent)\s+to\s*:?$/i;
const DEBIT_ANCHOR = /^(?:debited\s+from|paid\s+from|from)\s*:?(?:\s|$)/i;
// A line that starts the next section of the screen, so the payee block has ended.
const SECTION = /^(?:(?:payment|transfer|transaction)\s+details?\b|message\b|debited\s+from\b|paid\s+from\b|from\b|(?:phonepe\s+)?transaction\s+id\b|utr\b|upi\s+(?:ref|transaction)|bank\s+ref)/i;
// Lines in either block that never hold the amount: IDs and references, UPI IDs, phone numbers.
const NOT_AMOUNT_LINE = /\b(?:utr|ref(?:erence)?|transaction\s+id|txn\s*id|upi\s+id)\b|@|\+91/i;
const PAYEE_LINES = 5;
const DEBIT_LINES = 3;

// Trailing amount token: an optional sign (a correct ₹, Rs or INR, or any single misread glyph), then the number.
const TOKEN = /(?:^|\s)(₹|Rs\.?|INR|[^\s\d.,])?\s?(\d[\d,]*(?:\.\d{1,2})?)$/i;
const INDIAN_FORMAT = /^(?:\d{1,3}|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/;

// 'seven': the leading 7 was dropped as a misread sign. It ranks last: it wins only when the unstripped number
// is not printable as rupees ("7102") or the other row confirms the stripped value.
type Sign = 'rupee' | 'glyph' | 'none' | 'seven';
interface Reading {
  value: string; // cleaned, e.g. "4600"
  sign: Sign;
  formatted: boolean; // printed the way a UPI app prints rupees
}

const valid = (raw: string): string | null => {
  const v = cleanAmount(raw);
  return v && Number(v) > 0 && Number(v) <= MAX_EXPENSE_MAJOR ? v : null;
};

/** Every value one amount token could stand for. Exported for tests. */
export function readingsOf(line: string): Reading[] {
  const m = TOKEN.exec(line);
  if (!m) return [];
  const [, mark, digits] = m;
  const out: Reading[] = [];
  const add = (raw: string, sign: Sign) => {
    const value = valid(raw);
    if (value && !out.some((r) => r.value === value)) out.push({ value, sign, formatted: INDIAN_FORMAT.test(raw) });
  };
  if (mark) {
    add(digits, /^(?:₹|rs\.?|inr)$/i.test(mark) ? 'rupee' : 'glyph');
    return out;
  }
  add(digits, 'none');
  // No sign at all: the sign may have been read as a leading 7 ("₹102" -> "7102", "₹4,600" -> "74,600").
  const rest = digits.slice(1);
  if (digits.startsWith('7') && /^[1-9]/.test(rest)) add(rest, 'seven');
  return out;
}

// Keep the readings printed the way a UPI app prints rupees, when there are any.
const plausible = (rs: Reading[]): Reading[] => {
  const f = rs.filter((r) => r.formatted);
  return f.length > 0 ? f : rs;
};

// How sure a payee-block line is to be the amount rather than a name that ends in digits ("Apollo Pharmacy 24"):
// a real rupee sign, then a line that is only the amount ("102", "F4,600"), then a number after other text.
const lineRank = (line: string, rs: Reading[]): number =>
  rs.some((r) => r.sign === 'rupee') ? 0 : TOKEN.exec(line)?.index === 0 ? 1 : 2;

// Every line of the payee block is weighed, not the first with a number: OCR line order is not reliable (the
// avatar initials can follow the name), and a payee name may itself end in digits. Ties go to the later line,
// since the amount closes the block.
function payeeReadings(lines: readonly string[], at: number): Reading[] {
  let pick: { rank: number; rs: Reading[] } | null = null;
  for (const l of lines.slice(at + 1, at + 1 + PAYEE_LINES)) {
    if (SECTION.test(l)) break;
    if (/x{2,}/i.test(l) || NOT_AMOUNT_LINE.test(l)) continue;
    const rs = readingsOf(l);
    if (rs.length === 0) continue;
    const rank = lineRank(l, rs);
    if (!pick || rank <= pick.rank) pick = { rank, rs };
  }
  return pick?.rs ?? [];
}

function debitReadings(lines: readonly string[]): Reading[] {
  const at = lines.findIndex((l) => DEBIT_ANCHOR.test(l));
  if (at < 0) return [];
  for (const [i, l] of lines.slice(at, at + DEBIT_LINES).entries()) {
    if (i > 0 && SECTION.test(l)) break;
    if (NOT_AMOUNT_LINE.test(l)) continue;
    // The amount follows the masked account ("XXXX1301  102") or sits on its own line ("₹139").
    const tail = /x{2,}\d*\s+(\S.*)$/i.exec(l)?.[1] ?? (/x{2,}/i.test(l) || i === 0 ? null : l);
    const rs = tail ? readingsOf(tail) : [];
    if (rs.length > 0) return rs;
  }
  return [];
}

const RANK: Record<Sign, number> = { rupee: 0, glyph: 1, none: 2, seven: 3 };
const best = (rs: Reading[]): Reading[] => [...rs].sort((a, b) => RANK[a.sign] - RANK[b.sign]);
const choice = (r: Reading): AmountChoice => ({ amountText: r.value, currencyCode: 'INR' });

/**
 * The amount on a UPI detail screen, or null when the text has no "Paid to" payee block. The currency is
 * always INR (these apps are rupee-only), so it is never marked assumed; doubt about the number is carried
 * by the confidence and the alternatives instead.
 */
export function upiDetailAmount(lines: readonly string[]): AmountResult | null {
  const at = lines.findIndex((l) => PAYEE_ANCHOR.test(l));
  if (at < 0) return null;
  const payee = plausible(payeeReadings(lines, at));
  const debit = plausible(debitReadings(lines));
  if (payee.length === 0 && debit.length === 0) return null;

  if (payee.length > 0 && debit.length > 0) {
    const agreed = best(payee.filter((p) => debit.some((d) => d.value === p.value)));
    if (agreed.length > 0) {
      const sawRupee = [...payee, ...debit].some((r) => r.value === agreed[0].value && r.sign === 'rupee');
      return { ...choice(agreed[0]), confidence: sawRupee ? 'HIGH' : 'MEDIUM', alternatives: agreed.slice(1).map(choice) };
    }
    // The two rows disagree: offer both, the payee row first.
    const all = best(payee).concat(best(debit).filter((d) => !payee.some((p) => p.value === d.value)));
    return { ...choice(all[0]), confidence: 'LOW', alternatives: all.slice(1, 4).map(choice) };
  }

  // One row only. A single reading with a real rupee sign is certain; anything else is a guess to confirm.
  const one = best(payee.length > 0 ? payee : debit);
  const confidence = one.length === 1 && one[0].sign === 'rupee' ? 'HIGH' : 'LOW';
  return { ...choice(one[0]), confidence, alternatives: one.slice(1, 4).map(choice) };
}
