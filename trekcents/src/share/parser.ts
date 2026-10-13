import { parseAmountToMinor } from '../domain/money';
import { chooseAmount, type AmountChoice } from './amounts';
import { normalizeMerchant } from './merchants';
import { looksLikeReceipt, receiptCurrency, receiptMerchantLine, receiptTotal } from './receipt';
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
  rejectedReason?: 'NON_EXPENSE' | 'OTP' | 'REVERSAL' | 'FAILED';
  parserVersion: string;
  createdAt: number;
  expiresAt: number; // a candidate older than this is dropped, never turned into an expense (spec 25)
}

export const PARSER_VERSION = 'share-parser-v2';
// Raw shared content is kept in memory only; this bounds how long a screen left open may still use it.
export const CANDIDATE_TTL_MS = 30 * 60 * 1000;

const stamp = (now: number) => ({ parserVersion: PARSER_VERSION, createdAt: now, expiresAt: now + CANDIDATE_TTL_MS });

export const MAX_SHARED_TEXT = 8_000;

const normalize = (value: string) =>
  value.normalize('NFKC').replace(/[\u00a0\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

const rejected = (text: string): SharedExpenseCandidate['rejectedReason'] | undefined => {
  const t = text.toLowerCase();
  if (/\b(?:otp|one[- ]time password|verification code)\b/.test(t)) return 'OTP';
  if (/\b(?:reversed|reversal|reverted|refund(?:ed|s)?|refund processed)\b/.test(t)) return 'REVERSAL';
  if (/\b(?:failed|declined|unsuccessful|cancelled|canceled)\b/.test(t)) return 'FAILED';
  if (/\b(?:received|credited|credit of|money received|payment received)\b/.test(t) && !/\b(?:debited|spent|paid|charged|purchase)\b/.test(t)) return 'NON_EXPENSE';
  return undefined;
};

// A reviewable transaction that is not a plain purchase. These never block adding; they label it.
const kindOf = (text: string): ShareTransactionKind | undefined => {
  const t = text.toLowerCase();
  if (/\b(?:atm|cash withdrawal|cash advance|withdrawn)\b/.test(t)) return 'CASH_WITHDRAWAL';
  if (/\b(?:annual fee|late fee|service charge|finance charge|interest charge|overdraft|maintenance fee|processing fee|foreign transaction fee)\b/.test(t)) return 'FEE';
  if (/\b(?:neft|imps|rtgs|wire transfer|transfer(?:red)?|trf|zelle)\b/.test(t)) return 'TRANSFER';
  if (/\b(?:subscription|renewal|auto-?pay|recurring|membership|e-?mandate|monthly plan)\b/.test(t)) return 'SUBSCRIPTION';
  if (/\b(?:pending|authori[sz]ation|pre-?auth)\b/.test(t)) return 'PENDING';
  return undefined;
};

const trimMerchant = (raw: string) =>
  raw
    .replace(/\b(?:using|via|with|on)\s+(?:card|upi|account|wallet)\b.*$/i, '')
    .replace(/\bon\s+(?:\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}|\d{1,2}\s+[a-z]{3}).*$/i, '') // "... On 2026-10-11:12:30"
    .replace(/\b(?:card|acct|account|ref|reference)\b.*$/i, '')
    .replace(/\b(?:ending|xx|x{2,})\s*\d+.*$/i, '')
    .replace(/\d{6,}/g, '')
    .trim()
    .replace(/\s{2,}/g, ' ');

function merchantOf(text: string, profile?: ShareProfile): { merchant?: string; confidence: ShareConfidence } {
  const fromProfile = profile?.merchant?.exec(text)?.[1];
  if (fromProfile) {
    const value = trimMerchant(fromProfile);
    if (value.length >= 2 && value.length <= 60) return { merchant: value, confidence: 'HIGH' };
  }
  const patterns = [
    /\b(?:paid|payment(?:\s+of)?)\s+(?:(?:Rs\.?|[A-Z]{3})\s*)?[₹€£$]?\s*[0-9][0-9,]*(?:\.\d+)?\s+(?:to|at)\s+([^,.;|]{2,50})/i,
    /\b(?:spent|charged|purchase(?:d)?|transaction)\b[^.]{0,50}?\b(?:at|to)\s+([^,.;|]{2,50})/i,
    /\b(?:paid|payment)\s+(?:to\s+)?([^,.;|]{2,50})/i,
    /\b(?:at|to)\s+([^,.;|]{2,50})/i,
  ];
  for (const p of patterns) {
    const m = p.exec(text);
    if (!m?.[1]) continue;
    const value = trimMerchant(m[1]);
    if (value.length >= 2 && value.length <= 60) return { merchant: value, confidence: p === patterns[3] ? 'MEDIUM' : 'HIGH' };
  }
  return { confidence: 'NONE' };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const isoDate = (year: number, month: number, day: number): string | null => {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

// "10/11/2026", "18-09-26": unambiguous when one part is above 12; otherwise the sender's date
// order (profile or currency) decides. With no hint the date is left empty rather than guessed.
function numericDate(text: string, hint: { dayFirst: boolean; confidence: 'HIGH' | 'MEDIUM' } | null): { transactionDate?: string; confidence: ShareConfidence } {
  const m = /(?<![\d.:/-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\d:/-])/.exec(text);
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
  if (iso) return { transactionDate: iso[0].replace(/\//g, '-'), confidence: 'HIGH' };
  // "Oct 11, 2026" and "18 Sep 2026": month names are English only; the year is required.
  const monthFirst = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'i').exec(text);
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(20\\d{2})\\b`, 'i').exec(text);
  const parts = monthFirst ? [monthFirst[3], monthFirst[1], monthFirst[2]] : dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]] : null;
  if (parts) {
    const month = MONTHS.indexOf(parts[1].slice(0, 3).toLowerCase()) + 1;
    const out = isoDate(Number(parts[0]), month, Number(parts[2]));
    if (out) return { transactionDate: out, confidence: 'HIGH' };
  }
  return numericDate(text, hint);
}

// Line-aware merchant rules for multi-line screens (OCR of receipts and card detail views).
const AMOUNT_LINE = /^(?:[A-Z]{3}\s*)?(?:Rs\.?\s*)?[$₹€£]?\s*[0-9][0-9,]*(?:\.\d{1,3})?$/i;
export const NOT_MERCHANT = [
  /^(?:pending|posted|completed|successful|transaction successful|success|processing|paid|debited|credited|details?|transaction details?)$/i,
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

function merchantFromLines(lines: readonly string[]): { merchant?: string; confidence: ShareConfidence } {
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:paid|sent|paying|payment)\s+to\s*:?\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const merchant = cleanMerchant(m[1] || lines[i + 1] || '');
    if (merchant) return { merchant, confidence: 'HIGH' };
  }
  const at = lines.findIndex((l) => AMOUNT_LINE.test(l) && /\d/.test(l));
  const next = at >= 0 ? lines[at + 1] : undefined;
  if (next && !NOT_MERCHANT.some((r) => r.test(next))) {
    const merchant = cleanMerchant(next);
    if (merchant) return { merchant, confidence: 'MEDIUM' };
  }
  return { confidence: 'NONE' };
}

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
  if (isReceipt && (reject === 'REVERSAL' || reject === 'NON_EXPENSE')) reject = undefined;
  if (reject) {
    return {
      candidateId,
      sourceKind: kind,
      confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
      rejectedReason: reject,
      ...stamp(now),
    };
  }

  const total = isReceipt ? receiptTotal(lines) : null;
  const cur = total ? receiptCurrency(text) : null;
  const amount: ReturnType<typeof chooseAmount> = total
    ? { amountText: total, ...(cur && { currencyCode: cur.code }), ...(cur?.assumed && { assumed: true }), confidence: cur?.assumed ? 'LOW' : cur ? 'HIGH' : 'MEDIUM', alternatives: [] }
    : chooseAmount(text);
  const profile = detectProfile(text);
  const lined = lines.length > 1 ? merchantFromLines(lines) : { confidence: 'NONE' as ShareConfidence };
  const header = isReceipt ? receiptMerchantLine(lines) : undefined;
  const headed = header ? cleanMerchant(header) : undefined;
  const found = headed ? { merchant: headed, confidence: 'MEDIUM' as ShareConfidence } : lined.merchant ? lined : merchantOf(text, profile);
  const cleaned = found.merchant ? normalizeMerchant(found.merchant) : undefined;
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
