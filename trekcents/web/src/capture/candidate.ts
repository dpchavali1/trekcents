// Maps the shared parser's result (src/share/parser.ts) onto the existing expense form. Pure: it only builds the
// EntryState that ExpenseDialog starts from, so every save still goes through that form's validation and the
// normal create path. Nothing here saves, uploads or remembers anything.
import { isCurrencyCode } from '../../../src/domain/currencies';
import { parseAmountToMinor } from '../../../src/domain/money';
import { findPossibleDuplicate, type DuplicateExpense } from '../../../src/domain/duplicateExpense';
import type { EntryState } from '../../../src/features/expenses/entryForm';
import { parseSharedText, type SharedExpenseCandidate } from '../../../src/share/parser';
import { t } from '../i18n';

type Rejected = NonNullable<SharedExpenseCandidate['rejectedReason']>;

/** Why a text is not turned into an expense. The user can still add the expense by hand. */
export const rejectionMessage = (reason: Rejected): string => {
  switch (reason) {
    case 'OTP': return t('This looks like a verification code, not a purchase. Nothing was filled in.');
    case 'REFUND': case 'REVERSAL': return t('This looks like a refund or reversal, not a purchase. Nothing was filled in.');
    case 'INCOMING': return t('This looks like money received, not a purchase. Nothing was filled in.');
    case 'CARD_PAYMENT': return t('This looks like a card bill payment, not a purchase. Nothing was filled in.');
    case 'FAILED': return t('This looks like a failed transaction. Nothing was filled in.');
    default: return t('This does not look like a purchase. Nothing was filled in.');
  }
};

export interface Prefill {
  entry: EntryState;
  /** Currency the text pointed to; absent when it named none. */
  currencyCode?: string;
  /** A bare "$" was read as USD, or no currency was found: the user must confirm before the form opens. */
  needsCurrencyConfirm: boolean;
  found: { amount: boolean; merchant: boolean; date: boolean };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The form's starting state from a parsed candidate, or null when the parser rejected it. `currency` is what the
 * user confirmed (defaults to the candidate's). The payer, split and category are left as the form defaults:
 * the text says nothing reliable about them.
 */
export function prefillFromCandidate(c: SharedExpenseCandidate, base: EntryState, groupCurrency: string, currency?: string): Prefill | null {
  if (c.rejectedReason) return null;
  const hasAmount = !!c.amountText;
  const code = currency ?? c.currencyCode;
  const entry: EntryState = { ...base };
  if (hasAmount) entry.amountText = c.amountText!;
  if (code && isCurrencyCode(code) && code !== groupCurrency) entry.paidCurrency = code; // the rate stays blank: it is typed, never guessed
  if (c.merchant) entry.description = c.merchant;
  if (c.transactionDate && ISO_DATE.test(c.transactionDate)) entry.expenseDate = c.transactionDate;
  return {
    entry,
    currencyCode: c.currencyCode,
    needsCurrencyConfirm: hasAmount && (!!c.currencyAssumed || !c.currencyCode),
    found: { amount: hasAmount, merchant: !!c.merchant, date: !!c.transactionDate },
  };
}

/** Parse pasted or OCR'd text. The text is capped inside parseSharedText (MAX_SHARED_TEXT). */
export const candidateFromText = (text: string, sourceKind: 'TEXT' | 'IMAGE'): SharedExpenseCandidate => parseSharedText(text, `web-${Date.now().toString(36)}`, Date.now(), { sourceKind });

/** Advisory only: the same amount, currency, near date and place as a live expense in this group. */
export function duplicateOf(p: Prefill, groupCurrency: string, expenses: readonly DuplicateExpense[]): DuplicateExpense | null {
  const code = p.entry.paidCurrency ?? groupCurrency;
  const parsed = p.entry.amountText ? parseAmountToMinor(p.entry.amountText, code) : null;
  const minor = parsed?.ok ? parsed.value : 0;
  return findPossibleDuplicate({ amountMinor: minor, currencyCode: code, date: p.entry.expenseDate, description: p.entry.description }, expenses);
}
