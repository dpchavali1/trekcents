// Maps between the existing share candidate (the parser's output, the only transaction parser) and the small
// candidate an Inbox draft stores. No parsing happens here.
import { parseAmountToMinor } from '../../domain/money';
import type { CaptureCandidate, CaptureDraft } from '../../data/captureDrafts';
import { candidateFromImage, CANDIDATE_TTL_MS, PARSER_VERSION, type SharedExpenseCandidate } from '../../share/parser';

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
