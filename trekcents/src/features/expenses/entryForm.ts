// The "Add an expense" card as pure data (spec 2.4, 2.5, 12.1): the screen
// keeps this state, this module validates it and builds the expense. No
// financial arithmetic happens in components.
import { payerError, splitParticipantIds, AllocationFailure, type Participant } from '../../domain/allocate';
import { classify, type Category } from '../../domain/categories';
import { currencyExponent } from '../../domain/currencies';
import { compareDates, isLocalDate, type LocalDate } from '../../domain/dates';
import { EXPENSE_LIMITS } from '../../domain/expenseCommands';
import { formatMoney, maxMinor, parseAmountToMinor, type MoneyError } from '../../domain/money';
import type { ExpenseInput } from '../../data/repo';

export interface EntryState {
  amountText: string;
  description: string;
  // Set when the user picked a category (chip or "change"); otherwise the
  // classifier decides from the description.
  chosenCategoryId: string | null;
  payerId: string | null;
  expenseDate: LocalDate;
  receiptId: string | null;
}

export interface EntryContext {
  groupId: string;
  currencyCode: string;
  accountingStartDate: LocalDate;
  participants: readonly Participant[];
  categories?: readonly Category[];
}

// In focus order (spec 2.5: "focus first invalid field").
export const ENTRY_FIELDS = ['amount', 'description', 'payer', 'date'] as const;
export type EntryField = (typeof ENTRY_FIELDS)[number];

export type EntryError =
  | { field: 'amount'; code: MoneyError }
  | { field: 'description'; code: 'EMPTY' | 'TOO_LONG' }
  | { field: 'payer'; code: 'MISSING' | 'BEFORE_JOIN'; date?: LocalDate }
  | { field: 'date'; code: 'INVALID' | 'BEFORE_START' | 'NOBODY_SHARES' };

export type EntryResult =
  | { ok: true; expense: Omit<ExpenseInput, 'expenseId'> }
  | { ok: false; errors: EntryError[]; first: EntryField };

export function emptyEntry(today: LocalDate, payerId: string | null): EntryState {
  return { amountText: '', description: '', chosenCategoryId: null, payerId, expenseDate: today, receiptId: null };
}

// Edit sheet: start from the saved expense, keeping its category choice.
export function entryFromExpense(e: ExpenseInput): EntryState {
  return {
    amountText: amountText(e.originalAmountMinor, e.originalCurrencyCode),
    description: e.description,
    chosenCategoryId: e.categorySource === 'AUTO' ? null : e.categoryId,
    payerId: e.payerParticipantId,
    expenseDate: e.expenseDate,
    receiptId: e.receiptId ?? null,
  };
}

function amountText(minor: number, code: string): string {
  const exp = currencyExponent(code);
  const s = String(minor).padStart(exp + 1, '0');
  return exp ? `${s.slice(0, -exp)}.${s.slice(-exp)}` : s;
}

// Category shown under the description while typing (spec 4.3).
export function categoryFor(state: Pick<EntryState, 'description' | 'chosenCategoryId'>, ctx: Pick<EntryContext, 'categories'>) {
  return classify(state.description, {
    explicitCategoryId: state.chosenCategoryId ?? undefined,
    categories: ctx.categories,
  });
}

export function validateEntry(state: EntryState, ctx: EntryContext, now: number): EntryResult {
  const errors: EntryError[] = [];

  const amount = parseAmountToMinor(state.amountText, ctx.currencyCode);
  if (!amount.ok) errors.push({ field: 'amount', code: amount.error });

  const description = state.description.trim();
  if (!description) errors.push({ field: 'description', code: 'EMPTY' });
  else if (description.length > EXPENSE_LIMITS.description) errors.push({ field: 'description', code: 'TOO_LONG' });

  const dateOk = isLocalDate(state.expenseDate);
  if (!dateOk) errors.push({ field: 'date', code: 'INVALID' });
  else if (compareDates(state.expenseDate, ctx.accountingStartDate) < 0) errors.push({ field: 'date', code: 'BEFORE_START' });

  // Split is "Everyone" here; explicit splits arrive with the T10 sheet.
  const shape = {
    expenseId: 'draft',
    expenseDate: state.expenseDate,
    payerParticipantId: state.payerId ?? '',
    splitMode: 'AUTO_ELIGIBLE' as const,
    convertedGroupAmountMinor: amount.ok ? amount.value : 1,
  };
  const dateError = errors.some((e) => e.field === 'date');
  if (!state.payerId) errors.push({ field: 'payer', code: 'MISSING' });
  // A date before the start is the date's problem, not the payer's.
  else if (!dateError) {
    const p = payerError(shape, ctx.participants, ctx.accountingStartDate);
    if (p?.code === 'PAYER_BEFORE_JOIN') errors.push({ field: 'payer', code: 'BEFORE_JOIN', date: p.effectiveFromDate });
    else if (p) errors.push({ field: 'payer', code: 'MISSING' });
  }
  if (!dateError) {
    try {
      splitParticipantIds(shape, ctx.participants, ctx.accountingStartDate);
    } catch (e) {
      if (!(e instanceof AllocationFailure)) throw e;
      errors.push({ field: 'date', code: 'NOBODY_SHARES' });
    }
  }

  if (errors.length || !amount.ok) {
    const first = ENTRY_FIELDS.find((f) => errors.some((e) => e.field === f))!;
    return { ok: false, errors, first };
  }

  const category = categoryFor(state, ctx);
  return {
    ok: true,
    expense: {
      groupId: ctx.groupId,
      description,
      expenseDate: state.expenseDate,
      payerParticipantId: state.payerId!,
      splitMode: 'AUTO_ELIGIBLE',
      originalCurrencyCode: ctx.currencyCode,
      originalAmountMinor: amount.value,
      originalCurrencyExponent: currencyExponent(ctx.currencyCode),
      rateToGroupCurrency: '1',
      rateSource: 'SAME_CURRENCY',
      rateEnteredAt: now,
      convertedGroupAmountMinor: amount.value,
      categoryId: category.categoryId,
      categorySource: state.chosenCategoryId ? 'USER' : 'AUTO',
      ...(state.receiptId && { receiptId: state.receiptId }),
    },
  };
}

// English until T11 moves copy into i18n resources.
export function entryErrorMessage(e: EntryError, ctx: Pick<EntryContext, 'currencyCode' | 'participants'>): string {
  switch (e.field) {
    case 'amount':
      switch (e.code) {
        case 'EMPTY':
          return 'Enter how much was paid.';
        case 'INVALID_FORMAT':
          return 'Use digits only, like 450 or 450.50.';
        case 'NOT_POSITIVE':
          return 'The amount must be more than zero.';
        case 'TOO_MANY_DECIMALS': {
          const exp = currencyExponent(ctx.currencyCode);
          return exp ? `${ctx.currencyCode} allows at most ${exp} digits after the point.` : `${ctx.currencyCode} has no decimals.`;
        }
        case 'TOO_LARGE':
          return `That is more than ${formatMoney(maxMinor(currencyExponent(ctx.currencyCode)), ctx.currencyCode)}.`;
      }
      break;
    case 'description':
      return e.code === 'EMPTY'
        ? 'Say what it was for, or tap one of the suggestions.'
        : `Keep it under ${EXPENSE_LIMITS.description} characters.`;
    case 'payer':
      return e.code === 'MISSING' ? 'Choose who paid.' : `This person shares from ${e.date}. Pick a later date or another payer.`;
    case 'date':
      return e.code === 'BEFORE_START'
        ? 'This date is before the group started.'
        : e.code === 'NOBODY_SHARES'
          ? 'Nobody shares expenses on this date yet.'
          : 'Choose a valid date.';
  }
  return '';
}
