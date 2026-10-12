import { isCurrencyCode } from '../domain/currencies';
import { parseAmountToMinor } from '../domain/money';

export type ShareConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
export type ShareSourceKind = 'TEXT' | 'IMAGE' | 'URL';

export interface SharedExpenseCandidate {
  candidateId: string;
  sourceKind: ShareSourceKind;
  amountText?: string; // decimal text for the entry form
  amountMinor?: number; // the same amount in the currency's minor units, when the currency is known
  currencyCode?: string;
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

export const PARSER_VERSION = 'share-parser-v1';
// Raw shared content is kept in memory only; this bounds how long a screen left open may still use it.
export const CANDIDATE_TTL_MS = 30 * 60 * 1000;

const stamp = (now: number) => ({ parserVersion: PARSER_VERSION, createdAt: now, expiresAt: now + CANDIDATE_TTL_MS });

export const MAX_SHARED_TEXT = 8_000;

const ISO_CODES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'CAD', 'AUD', 'JPY', 'KWD'] as const;
const SYMBOLS: Record<string, string> = { '₹': 'INR', '€': 'EUR', '£': 'GBP' };

const normalize = (value: string) =>
  value.normalize('NFKC').replace(/[\u00a0\t\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

const cleanAmount = (raw: string): string | null => {
  let v = raw.replace(/\s/g, '').replace(/[.,]+$/, ''); // sentence punctuation, e.g. "Rs.500."
  if (!/^[0-9][0-9,.]*$/.test(v)) return null;
  if (v.includes('.') && v.includes(',')) v = v.replace(/,/g, '');
  else if (v.includes(',')) {
    // Treat comma as a thousands separator only when every trailing group is 3 digits.
    if (/^\d{1,3}(,\d{3})+(?:\.\d+)?$/.test(v)) v = v.replace(/,/g, '');
    else return null; // locale-decimal comma is intentionally ambiguous in V1.
  }
  return /^\d+(?:\.\d+)?$/.test(v) ? v : null;
};

const rejected = (text: string): SharedExpenseCandidate['rejectedReason'] | undefined => {
  const t = text.toLowerCase();
  if (/\b(?:otp|one[- ]time password|verification code)\b/.test(t)) return 'OTP';
  if (/\b(?:reversed|reversal|reverted|refunded|refund processed)\b/.test(t)) return 'REVERSAL';
  if (/\b(?:failed|declined|unsuccessful|cancelled|canceled)\b/.test(t)) return 'FAILED';
  if (/\b(?:received|credited|credit of|money received|payment received)\b/.test(t) && !/\b(?:debited|spent|paid|charged|purchase)\b/.test(t)) return 'NON_EXPENSE';
  return undefined;
};

function amountAndCurrency(text: string): { amountText?: string; currencyCode?: string; assumed?: boolean; confidence: ShareConfidence } {
  const upper = text.toUpperCase();

  // Prefer an explicit ISO currency code, before or after the amount.
  for (const code of ISO_CODES) {
    const before = new RegExp(`\\b${code}\\s*[:=-]?\\s*([0-9][0-9,.]*)`, 'i').exec(text);
    const after = new RegExp(`([0-9][0-9,.]*)\\s*${code}\\b`, 'i').exec(text);
    const raw = before?.[1] ?? after?.[1];
    const amountText = raw ? cleanAmount(raw) : null;
    if (amountText && isCurrencyCode(code)) return { amountText, currencyCode: code, confidence: 'HIGH' };
  }

  // Symbols that are effectively unambiguous for our V1 parser.
  for (const [symbol, code] of Object.entries(SYMBOLS)) {
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`${escaped}\\s*([0-9][0-9,.]*)`).exec(text);
    const amountText = m?.[1] ? cleanAmount(m[1]) : null;
    if (amountText) return { amountText, currencyCode: code, confidence: 'HIGH' };
  }

  // "Rs", "Rs." and "Rs.500" are the usual rupee spellings in Indian bank/UPI messages.
  const rs = /\bRs\.?\s*([0-9][0-9,.]*)/i.exec(text);
  const rsAmount = rs?.[1] ? cleanAmount(rs[1]) : null;
  if (rsAmount) return { amountText: rsAmount, currencyCode: 'INR', confidence: 'HIGH' };

  // A bare "$" could be CAD/AUD/SGD/etc., so USD is only an assumption: LOW confidence, and the
  // review screen makes the user confirm or change the currency before anything is added.
  const dollar = /\$\s*([0-9][0-9,.]*)/.exec(text);
  const dollarAmount = dollar?.[1] ? cleanAmount(dollar[1]) : null;
  if (dollarAmount) return { amountText: dollarAmount, currencyCode: 'USD', assumed: true, confidence: 'LOW' };

  // No safe currency means no amount pre-fill: EntryCard must not silently assume group currency.
  return { confidence: upper.includes('AMOUNT') ? 'LOW' : 'NONE' };
}

function merchantOf(text: string): { merchant?: string; confidence: ShareConfidence } {
  const patterns = [
    /\b(?:paid|payment(?:\s+of)?)\s+(?:(?:Rs\.?|[A-Z]{3})\s*)?[₹€£$]?\s*[0-9][0-9,]*(?:\.\d+)?\s+(?:to|at)\s+([^,.;|]{2,50})/i,
    /\b(?:spent|charged|purchase(?:d)?|transaction)\b[^.]{0,50}?\b(?:at|to)\s+([^,.;|]{2,50})/i,
    /\b(?:paid|payment)\s+(?:to\s+)?([^,.;|]{2,50})/i,
    /\b(?:at|to)\s+([^,.;|]{2,50})/i,
  ];
  for (const p of patterns) {
    const m = p.exec(text);
    if (!m?.[1]) continue;
    const value = m[1]
      .replace(/\b(?:using|via|with|on)\s+(?:card|upi|account|wallet)\b.*$/i, '')
      .replace(/\b(?:card|acct|account|ref|reference)\b.*$/i, '')
      .replace(/\b(?:ending|xx|x{2,})\s*\d+.*$/i, '')
      .replace(/\d{6,}/g, '')
      .trim()
      .replace(/\s{2,}/g, ' ');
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

function dateOf(text: string): { transactionDate?: string; confidence: ShareConfidence } {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-([0-2]\d|3[01])\b/.exec(text);
  if (iso) return { transactionDate: iso[0], confidence: 'HIGH' };
  // "Oct 11, 2026" and "18 Sep 2026": month names are English only; the year is required.
  const monthFirst = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, 'i').exec(text);
  const dayFirst = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}\\.?,?\\s+(20\\d{2})\\b`, 'i').exec(text);
  const parts = monthFirst ? [monthFirst[3], monthFirst[1], monthFirst[2]] : dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]] : null;
  if (parts) {
    const month = MONTHS.indexOf(parts[1].slice(0, 3).toLowerCase()) + 1;
    const out = isoDate(Number(parts[0]), month, Number(parts[2]));
    if (out) return { transactionDate: out, confidence: 'HIGH' };
  }
  return { confidence: 'NONE' };
}

// Line-aware merchant rules for multi-line screens (OCR of receipts and card detail views).
const AMOUNT_LINE = /^(?:[A-Z]{3}\s*)?(?:Rs\.?\s*)?[$₹€£]?\s*[0-9][0-9,]*(?:\.\d{1,3})?$/i;
const NOT_MERCHANT = [
  /^(?:pending|posted|completed|successful|transaction successful|success|processing|paid|debited|credited|details?|transaction details?)$/i,
  /\d{1,2}:\d{2}/, // times
  /\b(?:card|account|a\/c|acct|utr|ref(?:erence)?|txn|transaction id|statement|purchased|paid (?:by|from)|debited from|bank|upi)\b/i,
  /x{3,}/i, // masked numbers
  /^[\d\s\-*.]+$/,
];

const cleanMerchant = (value: string): string | undefined => {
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
  const reject = rejected(text);
  if (reject) {
    return {
      candidateId,
      sourceKind: kind,
      confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
      rejectedReason: reject,
      ...stamp(now),
    };
  }

  const amount = amountAndCurrency(text);
  const lined = lines.length > 1 ? merchantFromLines(lines) : { confidence: 'NONE' as ShareConfidence };
  const merchant = lined.merchant ? lined : merchantOf(text);
  const date = dateOf(text);
  const parsedMinor = amount.amountText && amount.currencyCode ? parseAmountToMinor(amount.amountText, amount.currencyCode) : null;
  const minor = parsedMinor?.ok ? parsedMinor.value : null;
  return {
    candidateId,
    sourceKind: kind,
    ...(amount.amountText && { amountText: amount.amountText }),
    ...(minor !== null && { amountMinor: minor }),
    ...(amount.currencyCode && { currencyCode: amount.currencyCode }),
    ...(amount.assumed && { currencyAssumed: true }),
    ...(merchant.merchant && { merchant: merchant.merchant, descriptionSuggestion: merchant.merchant }),
    ...(date.transactionDate && { transactionDate: date.transactionDate }),
    confidence: {
      amount: amount.amountText ? amount.confidence : 'NONE',
      currency: amount.currencyCode ? amount.confidence : amount.confidence === 'LOW' ? 'LOW' : 'NONE',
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
