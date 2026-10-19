// Maps between the existing share candidate (the parser's output, the only transaction parser) and the small
// candidate an Inbox draft stores. No parsing happens here.
import { parseAmountToMinor } from '../../domain/money';
import type { CaptureCandidate, CaptureDraft } from '../../data/captureDrafts';
import { isEnabled } from '../../config/features';
import { segmentTransactions } from '../../share/segment';
import type { PendingShareEnvelope } from '../../share/envelope';
import { candidateFromImage, CANDIDATE_TTL_MS, PARSER_VERSION, parseSharedText, type SharedExpenseCandidate } from '../../share/parser';

// What to keep of a candidate. A guess the user hasn't confirmed is flagged so the review asks about it again.
export function toCaptureCandidate(c: SharedExpenseCandidate, opts: { inferredCurrency?: boolean } = {}): CaptureCandidate {
  const requiresReview =
    !!c.rejectedReason || !!c.currencyAssumed || !!opts.inferredCurrency || !!c.amountAlternatives || (!!c.amountText && c.confidence.amount !== 'HIGH');
  return {
    amountText: c.amountText,
    currencyCode: c.currencyCode,
    merchant: c.merchant,
    transactionDate: c.transactionDate,
    description: c.descriptionSuggestion,
    requiresReview: requiresReview || undefined,
  };
}

export const hasDetails = (c: CaptureCandidate | undefined) => !!c && !!(c.amountText || c.merchant || c.description);

// A draft shown again for review. Stored values come back as suggestions only (LOW confidence, so never one-tap);
// nothing is added until the person confirms in the entry form.
export function candidateFromDraft(draft: Pick<CaptureDraft, 'captureId' | 'source' | 'candidate'>, now: number): SharedExpenseCandidate {
  const c = draft.candidate;
  const base = candidateFromImage(draft.captureId, now);
  const minor = c?.amountText && c.currencyCode ? parseAmountToMinor(c.amountText, c.currencyCode) : null;
  const level = c?.amountText ? 'LOW' : 'NONE';
  return {
    ...base,
    sourceKind: draft.source === 'SHARE_TEXT' || draft.source === 'PASTE' ? 'TEXT' : 'IMAGE',
    amountText: c?.amountText,
    amountMinor: minor?.ok ? minor.value : undefined,
    currencyCode: c?.currencyCode,
    merchant: c?.merchant,
    descriptionSuggestion: c?.description,
    transactionDate: c?.transactionDate,
    confidence: { amount: level, currency: c?.currencyCode ? 'LOW' : 'NONE', merchant: c?.merchant ? 'LOW' : 'NONE', date: c?.transactionDate ? 'LOW' : 'NONE' },
    parserVersion: PARSER_VERSION,
    expiresAt: now + CANDIDATE_TTL_MS,
  };
}

// "Needs details" until there is an amount or a name to show.
export function draftTitle(c: CaptureCandidate | undefined): { primary: string | null; amount: string | null } {
  const primary = c?.merchant || c?.description || null;
  const amount = c?.amountText ? (c.currencyCode ? `${c.currencyCode} ${c.amountText}` : c.amountText) : null;
  return { primary, amount };
}

// What a text capture keeps in the Inbox (an iOS-shared text, or a pasted one). Text is not stored: it is parsed by the one
// parser; if that finds nothing, the first words stay as the description (flagged for review) so the capture isn't lost as an
// empty "Needs details" card.
export const isSensitiveText = (text: string) =>
  /\b(?:pin|cvv|cvc|cvv2|passcode|passcodes|otp|password|one[- ]time|verification code|security code|login code)\b|\bto (?:sign|log) ?in\b/i.test(text);

// Runs of 6+ digits (card, account, phone, code numbers) keep at most their last 4.
export const maskDigits = (text: string) => text.replace(/\d[\d\s-]{4,}\d/g, (run) => {
  const digits = run.replace(/\D/g, '');
  return digits.length >= 6 ? `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}` : run;
});

// Sensitive text is never kept: callers that can refuse (Paste) check isSensitiveText first; an iOS envelope must still be
// acknowledged, so it becomes an empty "Needs details" placeholder.
export function candidateFromText(text: string, id: string, now: number, sourceKind?: 'TEXT' | 'URL'): CaptureCandidate {
  if (isSensitiveText(text)) return { requiresReview: true };
  const parsed = toCaptureCandidate(parseSharedText(text, id, now, { sourceKind }));
  if (hasDetails(parsed)) return parsed;
  return { description: maskDigits(text.replace(/\s+/g, ' ').trim()).slice(0, 200), requiresReview: true };
}

// A text holding several transactions (a statement or alert list) becomes one candidate per transaction, in source
// order, so "Save for later" loses none. Anything else is the single candidate above.
export function candidatesFromText(text: string, id: string, now: number, sourceKind?: 'TEXT' | 'URL'): CaptureCandidate[] {
  if (isSensitiveText(text) || !isEnabled('multiTransactionScreenshot')) return [candidateFromText(text, id, now, sourceKind)];
  const list = segmentTransactions(text, id, now, { sourceKind });
  if (!list || list.length < 2) return [candidateFromText(text, id, now, sourceKind)];
  return list.map((c) => toCaptureCandidate(c));
}

// What an iOS-shared envelope keeps in the Inbox. Images are read again at review (OCR is never run in the background),
// so they carry nothing.
export function candidateFromEnvelope(env: PendingShareEnvelope, now: number): CaptureCandidate | undefined {
  if (env.sourceKind === 'IMAGE' || typeof env.text !== 'string') return undefined;
  return candidatesFromText(env.text, env.candidateId, now, env.sourceKind)[0];
}

// The rest of a multi-transaction text envelope: stored as extra drafts with ids derived from the envelope id.
export function extraCandidatesFromEnvelope(env: PendingShareEnvelope, now: number): CaptureCandidate[] {
  if (env.sourceKind === 'IMAGE' || typeof env.text !== 'string') return [];
  return candidatesFromText(env.text, env.candidateId, now, env.sourceKind).slice(1);
}
