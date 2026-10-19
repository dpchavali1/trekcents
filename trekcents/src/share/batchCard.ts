import type { DuplicateLevel } from './duplicate';
import type { SharedExpenseCandidate } from './parser';

/**
 * The one rule for the compact Add card, for a single share and for each item of a multi-transaction share.
 * A transaction may use the compact "Add & next" card only when the single-item
 * one-tap rule would also pass: everything needed is known and nothing needs a second look. Anything else
 * opens the full form, as before.
 */
export function compactCardEligible(
  item: SharedExpenseCandidate,
  groupCurrencyCode: string,
  payerKnown: boolean,
  duplicate: DuplicateLevel | null,
  /** Single-item review only: signals the batch card never has. */
  extra: { currencyInferred?: boolean; altChosen?: boolean; groupSuggestionPending?: boolean } = {},
): boolean {
  return (
    payerKnown &&
    !extra.currencyInferred &&
    !extra.altChosen &&
    !extra.groupSuggestionPending &&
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
