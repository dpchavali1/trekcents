import type { DuplicateLevel } from './duplicate';
import type { SharedExpenseCandidate } from './parser';

/**
 * A transaction from a multi-transaction share may use the compact "Add & next" card only when the single-item
 * one-tap rule would also pass: everything needed is known and nothing needs a second look. Anything else
 * opens the full form, as before.
 */
export function compactCardEligible(
  item: SharedExpenseCandidate,
  groupCurrencyCode: string,
  payerKnown: boolean,
  duplicate: DuplicateLevel | null,
): boolean {
  return (
    payerKnown &&
    !duplicate &&
    !!item.amountText &&
    !!item.currencyCode &&
    item.currencyCode === groupCurrencyCode &&
    !!item.merchant &&
    !!item.descriptionSuggestion &&
    item.confidence.amount === 'HIGH' &&
    !item.currencyAssumed &&
    !item.rejectedReason &&
    !item.kind &&
    !item.isReceipt &&
    !item.amountAlternatives
  );
}
