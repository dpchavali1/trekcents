// When is an OCR read finished? `recognizeWithFallback` re-reads an image in bands when the whole-image read is
// not accepted. A payment screenshot is finished once it yields an amount; a bill is finished only once its
// total has been read, so a read that stopped at "Subtotal" is retried instead of shown as the bill.
import { parseSharedText } from './parser';
import { billMissingTotal } from './receipt';
import { segmentTransactions } from './segment';

/** Sharing: an amount, a merchant suggestion, a rejection (OTP, failed payment) or, with `multi`, a list. */
export function shareReadUseful(text: string, candidateId: string, createdAt: number, multi: boolean): boolean {
  if (billMissingTotal(text.split('\n'))) return false;
  const p = parseSharedText(text, candidateId, createdAt, { sourceKind: 'IMAGE' });
  return !!p.amountText || !!p.descriptionSuggestion || !!p.rejectedReason || (multi && !!segmentTransactions(text, candidateId, createdAt, { sourceKind: 'IMAGE' }));
}

/** Explicit bill scan: any amount, unless the read shows a bill whose total is missing. */
export function scanReadsAmount(text: string): boolean {
  if (billMissingTotal(text.split('\n'))) return false;
  return !!parseSharedText(text, 'scan', undefined, { sourceKind: 'IMAGE' }).amountText;
}
