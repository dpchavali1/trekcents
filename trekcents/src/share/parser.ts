import { minorToDecimalString, parseAmountToMinor } from '../domain/money';
import { columnReceiptTotal } from '../domain/receiptTotal';
import { chooseAmount, cleanAmount, type AmountChoice } from './amounts';
import { normalizeMerchant } from './merchants';
import { upiDetailAmount } from './upiAmount';
import { billArithmeticOff, billMissingTotal, looksLikeReceipt, receiptCurrency, receiptMerchantLine, receiptTotal, receiptTotalAlternatives } from './receipt';
import { dateOrderHint, detectProfile, type ShareProfile } from './profiles';

export type ShareConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type ShareSourceKind = 'TEXT' | 'IMAGE' | 'URL';
export type ShareTransactionKind = 'PENDING' | 'CASH_WITHDRAWAL' | 'TRANSFER' | 'FEE' | 'SUBSCRIPTION';

export interface SharedExpenseCandidate {
  candidateId: string;
  sourceKind: ShareSourceKind;
  amountText?: string; // decimal text for the entry form
  amountMinor?: number; // the same amount in the currency's minor units, when the currency is known
  currencyCode?: string;
  amountAlternatives?: AmountChoice[]; // other plausible amounts when the choice was close; the user can switch
  kind?: ShareTransactionKind; // what sort of transaction, when it is not a plain purchase
  isReceipt?: boolean; // looks like a till receipt: the amount is its Total line and line items are not split
  amountGuessed?: boolean; // a bill with no total, or one that does not add up: the amount is only a possible one
  currencyAssumed?: boolean; // a bare "$" was read as USD; the user must confirm the currency before adding
  merchant?: string;
  descriptionSuggestion?: string;
  transactionDate?: string;
  confidence: {
    amount: ShareConfidence;
    currency: ShareConfidence;
    merchant: ShareConfidence;
    date: ShareConfidence;
  };
  // REFUND, INCOMING and CARD_PAYMENT split what used to be REVERSAL / NON_EXPENSE so the review copy is accurate.
  rejectedReason?: 'NON_EXPENSE' | 'OTP' | 'REVERSAL' | 'REFUND' | 'FAILED' | 'INCOMING' | 'CARD_PAYMENT';
  parserVersion: string;
  createdAt: number;
  expiresAt: number; // a candidate older than this is dropped, never turned into an expense (spec 25)
}

export const PARSER_VERSION = 'share-parser-v2';
// Raw shared content is kept in memory only; this bounds how long a screen left open may still use it.
export const CANDIDATE_TTL_MS = 30 * 60 * 1000;

const stamp = (now: number) => ({ parserVersion: PARSER_VERSION, createdAt: now, expiresAt: now + CANDIDATE_TTL_MS });

// The total of a totals column read apart from its labels, as amount text; the receipt's currency sets the decimals.
function columnTotalText(lines: readonly string[], text: string): string | null {
  const code = receiptCurrency(text)?.code ?? 'USD';
  const minor = columnReceiptTotal(lines, code);
  return minor === null ? null : minorToDecimalString(minor, code);
}

export const MAX_SHARED_TEXT = 8_000;

const normalize = (value: string) =>
  value.normalize('NFKC').replace(/&amp;/gi, '&').replace(/[\u00a0\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

// Up to 40 characters, stepping over the decimal point of an amount but not the end of a sentence.
const GAP = '(?:[^.]|\\.(?=\\d)){0,40}';

const rejected = (text: string): SharedExpenseCandidate['rejectedReason'] | undefined => {
  const t = text.toLowerCase();
  if (/\b(?:otp|one[- ]time password|verification code)\b/.test(t)) return 'OTP';
  if (/\b(?:reversed|reversal|reverted)\b/.test(t)) return 'REVERSAL';
  if (/\brefund(?:ed|s)?\b|\bpending credit\b(?!\s*card)/.test(t)) return 'REFUND';
  // A failed attempt that was put back ("unsuccessful transaction ... credited") is a reversal.
  if (/\b(?:failed|unsuccessful)\b/.test(t) && /\bcredited\b/.test(t)) return 'REVERSAL';
  if (/\b(?:failed|declined|unsuccessful|cancelled|canceled)\b/.test(t)) return 'FAILED';
  // Money coming in, a reminder that something is due, or a card bill being paid: none is a new expense.
  if (/\b(?:is|are)\s+due\s+(?:on|by)\b|\bmin(?:imum)?\.?\s+(?:amount\s+)?due\b|\bpayment\s+(?:is\s+)?due\b|\bamount\s+due\b|\bbill\s+alert\b/.test(t)) return 'NON_EXPENSE';
  if (
    new RegExp(
      `\\bpaid\\b${GAP}\\bto your\\b[^.]*\\bcard\\b|\\bpayment\\b${GAP}\\b(?:posted|applied|credited|received)\\s+(?:to|on)\\s+your\\b` +
        `|\\bwe(?:'ve|’ve| have)?\\s+received\\s+(?:your|a)\\b${GAP}\\bpayment\\b` + // "We've received your $304.78 payment"
        `|\\bcredit\\s+card\\s+bill\\s+payment\\b` +
        `|\\bcredit\\s+card\\s+payment\\b(?!${GAP}\\bat\\s)(?=.*\\b(?:received|successful|successfully|posted)\\b)`, // "Your credit card payment of Rs 4,000 was successful"; not "... payment of $45 at Shell"
    ).test(t)
  ) return 'CARD_PAYMENT';
  // Paying the user's own card bill. A charge made to the card ("payment of $25 to Uber was charged to your card") is a purchase.
  if (
    new RegExp(`\\b(?:payment|auto-?pay)\\b${GAP}\\bto your\\b[^.]{0,40}\\bcard\\b|\\btowards your\\b[^.]{0,20}\\bcard\\b`).test(t) &&
    !/\b(?:charged|debited|spent|purchase)\b/.test(t)
  ) return 'CARD_PAYMENT';
  // Someone asking you for money has not been paid yet.
  if (new RegExp(`\\b(?:requested|requesting|requests)\\b${GAP}\\bfrom you\\b|\\b(?:payment|collect|money) request\\b`).test(t)) return 'NON_EXPENSE';
  if (/\b(?:deposited|direct deposit|just landed|landed in)\b/.test(t) || (/\b(?:added|loaded|topped up)\s+(?:in)?to your\s+(?:wallet|account|balance)\b/.test(t) && !/\b(?:debited|spent|paid|charged|purchase)\b/.test(t))) return 'INCOMING';
  if (/\b(?:received|credited|credit of|money received|payment received)\b/.test(t) && !/\b(?:debited|spent|paid|charged|purchase)\b/.test(t)) return 'INCOMING';
  return undefined;
};

// A reviewable transaction that is not a plain purchase. These never block adding; they label it.
const kindOf = (text: string): ShareTransactionKind | undefined => {
  const t = text.toLowerCase();
  if (/\b(?:atm|cash withdrawal|cash advance|withdrawn|wdl)\b/.test(t)) return 'CASH_WITHDRAWAL';
  if (/\b(?:annual fee|late fee|service charge|finance charge|interest charge|overdraft|maintenance fee|processing fee|foreign transaction fee)\b/.test(t)) return 'FEE';
  if (/\b(?:neft|imps|rtgs|wire transfer|transfer(?:red)?|trf|zelle)\b/.test(t)) return 'TRANSFER';
  if (/\b(?:subscription|renewal|auto-?pay|recurring|membership|e-?mandate|monthly plan)\b/.test(t)) return 'SUBSCRIPTION';
  // A hold that is the transaction itself, not a "temporary hold may apply" footnote on a purchase.
  if (/\btemporary hold\b(?!\s+may)/.test(t) && !/\b(?:spent|debited|charged|paid|purchase[d]?)\b/.test(t)) return 'PENDING';
  if (/\b(?:pending|(?:charge|chrge) or hold|authori[sz]ation|authori[sz]ed|pre-?auth|waiting for (?:your )?approval|awaiting (?:confirmation|settlement)|not yet (?:posted|settled))\b/.test(t)) return 'PENDING';
  return undefined;
};

const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

// Text that follows a merchant name in alert wording, never part of it.
const TRAILING = [
  /\s*\((?:upi|ref)\b.*$/i, // "(UPI Ref No ...)"
  /\b(?:using|via|with|on)\s+(?:card|upi|account|wallet)\b.*$/i,
  /\s+(?:via|thru|through|using)\b.*$/i,
  new RegExp(`\\s+on\\s+(?:\\d{1,2}(?:st|nd|rd|th)?[-/ ]?${MONTH_RE}\\b|${MONTH_RE}\\.?\\s+\\d).*$`, 'i'), // "on 15-JAN-2025", "on Feb 17"
  /\s+on\s+(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{1,2}\s+[a-z]{3}).*$/i, // "... On 2026-10-11:12:30"
  /\s+(?:at\s+)?\d{1,2}:\d{2}.*$/, // a time of day
  /\s+(?:was|is|has|have|will|exceeds|on your|on card|with (?:credit |debit )?card)\b.*$/, // sentence continues (lower case: names are not)
  /\b(?:card|acct|account|ref|reference)\b.*$/i,
  /\b(?:ending|xx|x{2,})\s*\d+.*$/i,
  // Payment labels that follow the payee in UPI shares: "Swiggy UPI transaction ID: ...", "Chai Point UPI Ref No".
  /\s+(?:upi|utr|rrn|txn|transaction\s+id|google\s+transaction|phonepe\s+transaction)\b.*$/i,
];

// A UPI id ("name@bank"), optionally labelled "VPA". Emails ("x@gmail.com") have a dot after the "@" and do not match.
const VPA = /^(?:vpa\s*:?\s*)?([a-z0-9][a-z0-9._-]*)@[a-z][a-z0-9]*$/i;
// Parts of a UPI id that name the payment app or QR scheme, not the payee.
const VPA_NOISE = new Set(['paytmqr', 'paytm', 'bharatpe', 'gpay', 'googlepay', 'phonepe', 'upi', 'bhim', 'qr', 'pay', 'payment', 'payments', 'mab']);

/**
 * The readable name in a UPI id: "bigbasket@ybl" -> "Bigbasket", "ravi.kumar99@okaxis" -> "Ravi Kumar".
 * Returns the value unchanged when it is not a UPI id, and '' when the id has no readable name
 * ("paytmqr28100505@paytm", "9876543210@ybl"): an empty title is better than a junk one.
 */
const readableVpa =(value: string): string => {
  const m = VPA.exec(value.trim());
  if (!m) return value;
  const words = m[1]
    .split(/[._-]+/)
    .map((w) => w.replace(/\d+$/, '').toLowerCase())
    .filter((w) => /^[a-z]{3,}$/.test(w) && /[aeiouy]/.test(w) && !VPA_NOISE.has(w));
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
};

// Words that start an instruction or a pronoun phrase ("to dispute", "to view details"), not a name.
const NOT_START =
  '(?!\\d{1,2}:\\d{2}|[+$₹€£]|-\\s|(?:dispute|view|block|pay|report|receive|process|transfer|cover|stop|call|contact|know|check|opt|get|reply|update|unsubscribe|ensure|deactivate|track|your|you|an?|the|its?|this|that|rs|inr|usd|sgd|aed|eur|gbp|(?:credit|debit)?\\s*card)\\b)';
const STARTS_BADLY = new RegExp(`^${NOT_START}`, 'i');

const trimMerchant = (raw: string) => {
  let v = raw;
  for (const re of TRAILING) v = v.replace(re, '');
  // A UPI id ("name@bank") is kept whole; its digit runs are part of the id, not a reference number.
  if (!VPA.test(v.trim())) v = v.replace(/\d{6,}/g, '');
  v = v.trim().replace(/\s{2,}/g, ' ').replace(/[\s-]+$/, '');
  return STARTS_BADLY.test(v) ? v : '';
};

const NAME = '([^,.;|]{2,50})';
// [pattern, confidence]; first pattern with a usable name wins.
const MERCHANT_PATTERNS: readonly (readonly [RegExp, ShareConfidence])[] = [
  [/\b(?:paid|payment(?:\s+of)?)\s+(?:(?:Rs\.?|[A-Z]{3})\s*)?[₹€£$]?\s*[0-9][0-9,]*(?:\.\d+)?\s+(?:to|at)\s+([^,.;|]{2,50})/i, 'HIGH'],
  [new RegExp(`\\b(?:transaction|purchase|charge|payment)s?\\b${GAP}\\bwith\\s+${NOT_START}((?:[^,;|.]|\\.(?=\\w)){2,50})`, 'i'), 'HIGH'], // "transaction of $30 with EXXON on ..."
  [/\bMerch(?:ant)?\s*:\s*(.+?)(?=\s+(?:View|Call|Reply|Text|Txt)\b|$)/i, 'HIGH'],
  [/\btowards\s+([^,.;|]{2,50}?)(?=\s+for\b|[,.;|]|$)/i, 'HIGH'],
  [new RegExp(`\\bfor\\s+${NOT_START}(.{2,50}?)\\s+(?:will be|ID\\s*:|UMN\\b|RRN\\b)`, 'i'), 'HIGH'], // mandates: "for StreamingApp ID: ..."
  [new RegExp(`\\bdebited\\b[^;]{0,80};\\s*${NAME}?\\s+credited\\b`, 'i'), 'HIGH'], // "debited ...; PAYEE credited"
  [new RegExp(`\\d{1,2}[-/][a-z]{3,}[-/]\\d{2,4}\\s+on\\s+${NOT_START}${NAME}`, 'i'), 'HIGH'], // "on 06-Sep-25 on Swiggy."
  [new RegExp(`\\bon\\s+${NOT_START}([A-Za-z][^\\d,;|]{1,40}?)\\s+\\d{1,2}[-/]\\d{1,2}[-/]\\d{2,4}`, 'i'), 'HIGH'], // "on BURGRILL 04-12-2025"
  [new RegExp(`\\b(?:spent|used|charged|purchase(?:d)?|transaction)\\b(?:[^.]|\\.(?=\\d)){0,50}?\\b(?:at|to)\\s+${NOT_START}${NAME}`, 'i'), 'HIGH'],
  [new RegExp(`\\bfrom\\s+${GAP}?\\bto\\s+${NOT_START}${NAME}`, 'i'), 'HIGH'], // "from A/c ... to PAYEE"
  [/\binfo\s*[:-]\s*([^.;|]{2,50})/i, 'MEDIUM'],
  [new RegExp(`\\b(?:paid|payment)\\s+(?:(?:to|at)\\s+)?${NOT_START}${NAME}`, 'i'), 'HIGH'],
  [/\bfor\s+(?!RS\b|INR\b)([A-Z][A-Z0-9 &'-]{2,40})\s*$/, 'MEDIUM'], // "deducted ... for SALIK RECHARGE"
  [new RegExp(`\\b(?:at|to)\\s+${NOT_START}${NAME}`, 'i'), 'MEDIUM'],
];

// A name never runs on past the end of its line: "paid to Swiggy⏎UPI transaction ID: ...⏎To: SWIGGY" is "Swiggy".
// `breaks` are the offsets in `text` where the message had a line break. A name pattern stops at "." and so
// would cut a UPI id like "ravi.kumar@okaxis" short: a UPI id is read whole instead.
const toLineEnd = (m: RegExpExecArray, text: string, breaks: readonly number[]): string => {
  const start = m.index + Math.max(0, m[0].indexOf(m[1]));
  const end = breaks.find((b) => b > start);
  const id = /^(?:vpa\s*:?\s*)?[a-z0-9][a-z0-9._-]*@[a-z][a-z0-9]*(?![\w@]|\.\w)/i.exec(text.slice(start));
  if (id) return id[0];
  return end === undefined ? m[1] : m[1].slice(0, end - start);
};

function merchantOf(text: string, profile?: ShareProfile, breaks: readonly number[] = []): { merchant?: string; confidence: ShareConfidence } {
  const fromProfile = profile?.merchant?.exec(text);
  if (fromProfile?.[1]) {
    const value = trimMerchant(toLineEnd(fromProfile, text, breaks));
    if (value.length >= 2 && value.length <= 60) return { merchant: value, confidence: 'HIGH' };
  }
  for (const [p, confidence] of MERCHANT_PATTERNS) {
    const m = p.exec(text);
    if (!m?.[1]) continue;
    const value = trimMerchant(toLineEnd(m, text, breaks));
    if (value.length >= 2 && value.length <= 60) return { merchant: value, confidence };
  }
  return { confidence: 'NONE' };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const isoDate = (year: number, month: number, day: number): string | null => {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

// "10/11/2026", "18-09-26": unambiguous when one part is above 12; otherwise the sender's date
// order (profile or currency) decides. With no hint the date is left empty rather than guessed.
function numericDate(text: string, hint: { dayFirst: boolean; confidence: 'HIGH' | 'MEDIUM' } | null): { transactionDate?: string; confidence: ShareConfidence } {
  const m = /(?<![\d./-])(?<!\d:)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\d:/-])/.exec(text);
  if (!m) return { confidence: 'NONE' };
  const [a, b] = [Number(m[1]), Number(m[2])];
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  if (year < 2000 || year > 2099) return { confidence: 'NONE' };
  let day: number;
  let month: number;
  let confidence: ShareConfidence = 'HIGH';
  if (a > 12 && b <= 12) [day, month] = [a, b];
  else if (b > 12 && a <= 12) [day, month] = [b, a];
  else if (a === b) [day, month] = [a, b];
  else if (hint) {
    [day, month] = hint.dayFirst ? [a, b] : [b, a];
    confidence = hint.confidence;
  } else return { confidence: 'NONE' };
  const out = isoDate(year, month, day);
  return out ? { transactionDate: out, confidence } : { confidence: 'NONE' };
}

function dateOf(text: string, hint: { dayFirst: boolean; confidence: 'HIGH' | 'MEDIUM' } | null = null): { transactionDate?: string; confidence: ShareConfidence } {
  const iso = /\b(20\d{2})[-/](0[1-9]|1[0-2])[-/]([0-2]\d|3[01])\b/.exec(text);
  if (iso) {
    // A printed but impossible date (2026-02-30) is no date: don't fall through and guess another one.
    const out = isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return out ? { transactionDate: out, confidence: 'HIGH' } : { confidence: 'NONE' };
  }
  // "Oct 11, 2026" and "18 Sep 2026": month names are English only; the year is required.
  const monthFirst = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'i').exec(text);
  // "18 Sep 2026", "06-Mar-16", "03Apr18", "05/JAN/2016": a month name makes a two-digit year unambiguous.
  // No year ("04 SEP 13:03") means no date.
  const dayFirst = new RegExp(`(?<![\\d:])(\\d{1,2})(?:st|nd|rd|th)?[-/ ]{0,2}${MONTH_RE}(?![a-z])\\.?,?[-/ ]{0,2}(\\d{4}|\\d{2})(?![\\d:])`, 'i').exec(text);
  const dayFirstYear = dayFirst ? (dayFirst[3].length === 2 ? 2000 + Number(dayFirst[3]) : Number(dayFirst[3])) : 0;
  const parts = monthFirst ? [monthFirst[3], monthFirst[1], monthFirst[2]] : dayFirst && dayFirstYear >= 2000 && dayFirstYear <= 2099 ? [String(dayFirstYear), dayFirst[2], dayFirst[1]] : null;
  if (parts) {
    const month = MONTHS.indexOf(parts[1].slice(0, 3).toLowerCase()) + 1;
    const out = isoDate(Number(parts[0]), month, Number(parts[2]));
    if (out) return { transactionDate: out, confidence: 'HIGH' };
  }
  return numericDate(text, hint);
}

// Line-aware merchant rules for multi-line screens (OCR of receipts and card detail views).
// The three letters are a currency code, never a reference label ("Ref 631912345678", "UTR 6319...").
const AMOUNT_LINE = /^(?:(?!ref\b|utr\b|rrn\b|txn\b)[A-Z]{3}\s*)?(?:Rs\.?\s*)?[$₹€£]?\s*[0-9][0-9,]*(?:\.\d{1,3})?$/i;
export const NOT_MERCHANT = [
  /^(?:pending|posted|completed|successful|transaction successful|success|processing|paid|debited|credited|details?|transaction details?)$/i,
  /^not\s+you\b/i, // "Not You? Call ..." in bank SMS
  /\d{1,2}:\d{2}/, // times
  /\b(?:card|account|a\/c|acct|utr|ref(?:erence)?|txn|transaction id|statement|purchased|paid (?:by|from)|debited from|bank|upi)\b/i,
  /x{3,}/i, // masked numbers
  /^[\d\s\-*.]+$/,
];

export const cleanMerchant = (value: string): string | undefined => {
  const v = value
    .replace(/\bx{2,}\s*\d*/gi, '')
    .replace(/\d{4,}/g, '') // last-4, UTR and reference numbers never become text
    .replace(/[|*]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return v.length >= 2 && v.length <= 60 && /[A-Za-z\u0900-\u0DFF]{2}/.test(v) ? v : undefined;
};

// A UPI payee row: optional avatar initial ("S"), the name, then the amount ("S SPOTIFY ₹139"). The amount
// token is any short glyph plus digits so a misread rupee sign is dropped too.
const PAYEE_AMOUNT_TAIL = /\s+\S?\s?\d[\d,]*(?:\.\d{1,2})?$/;
const payeeName = (line: string): string => {
  const v = line.replace(PAYEE_AMOUNT_TAIL, '').trim();
  const avatar = /^([A-Za-z])\s+(\S.*)$/.exec(v);
  return avatar && avatar[2][0].toUpperCase() === avatar[1].toUpperCase() ? avatar[2] : v;
};

function merchantFromLines(lines: readonly string[]): { merchant?: string; confidence: ShareConfidence } {
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:paid|sent|paying|payment)\s+to\s*:?\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    if (m[1]) {
      const merchant = cleanMerchant(m[1]);
      if (merchant) return { merchant, confidence: 'HIGH' };
      continue;
    }
    // The name is on a following line; a lone avatar letter may come first.
    for (const next of lines.slice(i + 1, i + 4)) {
      if (next.length === 1) continue;
      const merchant = cleanMerchant(payeeName(next));
      if (merchant) return { merchant, confidence: 'HIGH' };
      break;
    }
  }
  const at = lines.findIndex((l) => AMOUNT_LINE.test(l) && /\d/.test(l));
  const next = at >= 0 ? lines[at + 1] : undefined;
  if (next && !NOT_MERCHANT.some((r) => r.test(next))) {
    const merchant = cleanMerchant(next);
    if (merchant) return { merchant, confidence: 'MEDIUM' };
  }
  return { confidence: 'NONE' };
}

// Indian UPI apps only (Google Pay is global, so it is not a rupee cue by itself).
const UPI_APP = /\b(?:UPI|PhonePe|Paytm|BHIM)\b/i;

export function parseSharedText(
  raw: string,
  candidateId: string,
  now: number = Date.now(),
  opts: { sourceKind?: ShareSourceKind } = {},
): SharedExpenseCandidate {
  const capped = raw.slice(0, MAX_SHARED_TEXT);
  const text = normalize(capped).slice(0, MAX_SHARED_TEXT);
  const lines = capped.split(/\r?\n/).map(normalize).filter(Boolean);
  const kind: ShareSourceKind = opts.sourceKind ?? (/^https?:\/\//i.test(text) ? 'URL' : 'TEXT');
  const isReceipt = looksLikeReceipt(lines);
  let reject = rejected(text);
  // "Refunds within 30 days" and "credit card" are ordinary receipt boilerplate.
  if (isReceipt && reject && reject !== 'OTP' && reject !== 'FAILED') reject = undefined;
  if (reject) {
    return {
      candidateId,
      sourceKind: kind,
      confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
      rejectedReason: reject,
      ...stamp(now),
    };
  }

  const reject2 = (reason: NonNullable<SharedExpenseCandidate['rejectedReason']>): SharedExpenseCandidate => ({
    candidateId,
    sourceKind: kind,
    confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
    rejectedReason: reason,
    ...stamp(now),
  });
  // No line pairs a total label with its figure: a totals column that adds up (the scan reader's rule) still gives
  // the total, before the generic search could take a unit price beside "Amount paid".
  const total = (isReceipt ? receiptTotal(lines) : null) ?? columnTotalText(lines, text);
  const cur = total ? receiptCurrency(text) : null;
  // A UPI app's payment detail screen is read by its layout (payee row + debited-from row), not by symbol
  // search: the recognizer misreads or drops its rupee sign too often (see upiAmount.ts).
  const upi = !isReceipt && UPI_APP.test(text) ? upiDetailAmount(lines) : null;
  let amount: ReturnType<typeof chooseAmount> = total
    ? { amountText: total, ...(cur && { currencyCode: cur.code }), ...(cur?.assumed && { assumed: true }), confidence: cur?.assumed ? 'LOW' : cur ? 'HIGH' : 'MEDIUM', alternatives: [] }
    : upi ?? chooseAmount(lines.join('\n')); // keep line breaks so each label scores only its own line's amount
  // A bill whose total does not add up, or that shows parts of a bill but no total, gives only a possible amount
  // (the test that makes OCR re-read in bands). When the printed total misses, its sum and other totals are offered.
  const guessed = !!amount.amountText && !upi && (total ? billArithmeticOff(lines) : lines.length >= 4 && billMissingTotal(lines));
  if (guessed && total && cur) {
    const others = receiptTotalAlternatives(lines).map((a): AmountChoice => ({ amountText: a, currencyCode: cur.code, ...(cur.assumed && { assumed: true }) }));
    amount = { ...amount, confidence: 'LOW', alternatives: others };
  } else if (guessed) amount = { ...amount, confidence: 'LOW' };
  const profile = detectProfile(text);
  // A balance or an "insufficient funds" notice with no purchase amount is not an expense.
  if (!isReceipt && !amount.amountText && /\b(?:available|avl|current|closing)\s+bal(?:ance)?\b|\binsufficient\b/i.test(text)) return reject2('NON_EXPENSE');
  // "debited by 75.0": some senders (SBI) omit the currency entirely. Take the sender's home currency, flagged as assumed.
  if (!isReceipt && !amount.amountText && amount.confidence === 'NONE' && profile?.currency) {
    const bare = /\b(?:debited|spent|paid|sent|withdrawn)\s+(?:by|for|with|of)?\s*(\d[\d,]*(?:\.\d+)?)(?![\d:/-])/i.exec(text);
    const value = bare ? cleanAmount(bare[1]) : null;
    if (value) amount = { amountText: value, currencyCode: profile.currency, assumed: true, confidence: 'LOW', alternatives: [] };
  }
  const lined = lines.length > 1 ? merchantFromLines(lines) : { confidence: 'NONE' as ShareConfidence };
  const header = isReceipt ? receiptMerchantLine(lines) : undefined;
  const headed = header ? cleanMerchant(header) : undefined;
  const joined = lines.join(' ');
  const breaks: number[] = [];
  if (joined === text) {
    let at = -1;
    for (const line of lines.slice(0, -1)) {
      at += line.length + 1;
      breaks.push(at); // the space that stands for this line break
    }
  }
  const found = headed ? { merchant: headed, confidence: 'MEDIUM' as ShareConfidence } : lined.merchant ? lined : merchantOf(text, profile, breaks);
  const named = found.merchant ? readableVpa(found.merchant) : undefined;
  const cleaned = named ? normalizeMerchant(named) : undefined;
  const merchant: { merchant?: string; confidence: ShareConfidence } = cleaned ? { merchant: cleaned, confidence: found.confidence } : { confidence: 'NONE' };
  const date = dateOf(text, dateOrderHint(profile, amount.currencyCode, amount.assumed));
  const txKind = isReceipt ? undefined : kindOf(text);
  const parsedMinor = amount.amountText && amount.currencyCode ? parseAmountToMinor(amount.amountText, amount.currencyCode) : null;
  const minor = parsedMinor?.ok ? parsedMinor.value : null;
  return {
    candidateId,
    sourceKind: kind,
    ...(amount.amountText && { amountText: amount.amountText }),
    ...(minor !== null && { amountMinor: minor }),
    ...(amount.currencyCode && { currencyCode: amount.currencyCode }),
    ...(amount.assumed && { currencyAssumed: true }),
    ...(amount.alternatives.length > 0 && { amountAlternatives: amount.alternatives }),
    ...(txKind && { kind: txKind }),
    ...(isReceipt && total && { isReceipt: true }),
    ...(guessed && { amountGuessed: true }),
    ...(merchant.merchant && { merchant: merchant.merchant, descriptionSuggestion: merchant.merchant }),
    ...(date.transactionDate && { transactionDate: date.transactionDate }),
    confidence: {
      amount: amount.amountText ? amount.confidence : 'NONE',
      currency: amount.currencyCode ? (amount.assumed ? 'LOW' : 'HIGH') : amount.confidence === 'LOW' ? 'LOW' : 'NONE',
      merchant: merchant.confidence,
      date: date.confidence,
    },
    ...stamp(now),
  };
}

export function candidateFromImage(candidateId: string, now: number = Date.now()): SharedExpenseCandidate {
  return {
    ...stamp(now),
    candidateId,
    sourceKind: 'IMAGE',
    confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
  };
}
