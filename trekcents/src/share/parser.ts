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

function amountAndCurrency(text: string): { amountText?: string; currencyCode?: string; confidence: ShareConfidence } {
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

  // A bare "$" is deliberately not assigned to USD: it could be CAD/AUD/SGD/etc.
  const dollar = /\$\s*([0-9][0-9,.]*)/.exec(text);
  if (dollar?.[1] && cleanAmount(dollar[1])) return { confidence: 'LOW' };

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

function dateOf(text: string): { transactionDate?: string; confidence: ShareConfidence } {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-([0-2]\d|3[01])\b/.exec(text);
  return iso ? { transactionDate: iso[0], confidence: 'HIGH' } : { confidence: 'NONE' };
}

export function parseSharedText(raw: string, candidateId: string, now: number = Date.now()): SharedExpenseCandidate {
  const text = normalize(raw.slice(0, MAX_SHARED_TEXT)).slice(0, MAX_SHARED_TEXT);
  const reject = rejected(text);
  if (reject) {
    return {
      candidateId,
      sourceKind: /^https?:\/\//i.test(text) ? 'URL' : 'TEXT',
      confidence: { amount: 'NONE', currency: 'NONE', merchant: 'NONE', date: 'NONE' },
      rejectedReason: reject,
      ...stamp(now),
    };
  }

  const amount = amountAndCurrency(text);
  const merchant = merchantOf(text);
  const date = dateOf(text);
  const parsedMinor = amount.amountText && amount.currencyCode ? parseAmountToMinor(amount.amountText, amount.currencyCode) : null;
  const minor = parsedMinor?.ok ? parsedMinor.value : null;
  return {
    candidateId,
    sourceKind: /^https?:\/\//i.test(text) ? 'URL' : 'TEXT',
    ...(amount.amountText && { amountText: amount.amountText }),
    ...(minor !== null && { amountMinor: minor }),
    ...(amount.currencyCode && { currencyCode: amount.currencyCode }),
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
