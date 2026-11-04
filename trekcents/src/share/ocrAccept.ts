// When is an OCR read finished? `recognizeWithFallback` re-reads an image in bands when the whole-image read is
// not accepted. A payment screenshot is finished once it yields an amount; a bill is finished only once its
// total has been read and its parts add up, so a read that stopped at "Subtotal" or misread a digit is retried.
import { parseSharedText } from './parser';
import { billArithmeticOff, billMissingTotal } from './receipt';
import { segmentTransactions } from './segment';

/** Sharing: an amount, a merchant suggestion, a rejection (OTP, failed payment) or, with `multi`, a list. */
export function shareReadUseful(text: string, candidateId: string, createdAt: number, multi: boolean): boolean {
  if (unfinishedBill(text)) return false;
  const p = parseSharedText(text, candidateId, createdAt, { sourceKind: 'IMAGE' });
  return !!p.amountText || !!p.descriptionSuggestion || !!p.rejectedReason || (multi && !!segmentTransactions(text, candidateId, createdAt, { sourceKind: 'IMAGE' }));
}

/** Explicit bill scan: any amount, unless the read shows an unfinished bill. */
export function scanReadsAmount(text: string): boolean {
  if (unfinishedBill(text)) return false;
  return !!parseSharedText(text, 'scan', undefined, { sourceKind: 'IMAGE' }).amountText;
}

/** A bill read that stopped before its total, or whose subtotal and charges do not add up to it. */
function unfinishedBill(text: string): boolean {
  const lines = text.split('\n');
  return billMissingTotal(lines) || billArithmeticOff(lines);
}
