import { conversionText, formatMoney } from '../../i18n/money';
import { tr } from '../../i18n/core';
// The "Add an expense" card as pure data (spec 2.4, 2.5, 12.1): the screen
// keeps this state, this module validates it and builds the expense. No
// financial arithmetic happens in components.
import { effectiveFrom, payerError, splitParticipantIds, AllocationFailure, type Participant, type SplitMode } from '../../domain/allocate';
import { classify, type Category, type CategoryOverride } from '../../domain/categories';
import { currencyExponent } from '../../domain/currencies';
import { compareDates, isLocalDate, type LocalDate } from '../../domain/dates';
import { EXPENSE_LIMITS } from '../../domain/expenseCommands';
import { convertMinor, maxMinor, parseAmountToMinor, parseRate, type MoneyError } from '../../domain/money';
import type { ExpenseInput } from '../../data/repo';
import { dateLabel } from '../format';

export interface EntryState {
  amountText: string;
  // Set only when paid in a currency other than the group's (spec 4.1 #2).
  paidCurrency: string | null;
  // "1 paidCurrency = rateText group currency"; typed, never guessed (spec 5.1).
  rateText: string;
  description: string;
  // Set when the user picked a category (chip or "change"); otherwise the
  // classifier decides from the description.
  chosenCategoryId: string | null;
  payerId: string | null;
  expenseDate: LocalDate;
  // null = everyone sharing on the date (AUTO_ELIGIBLE); else an explicit set.
  splitIds: string[] | null;
  // The "Include them anyway?" answer for people in an explicit split who
  // had not joined by the date (spec 3.3); see preJoinKey.
  preJoinOk: string | null;
  receiptId: string | null;
}

export interface EntryContext {
  groupId: string;
  currencyCode: string;
  accountingStartDate: LocalDate;
  participants: readonly Participant[];
  categories?: readonly Category[];
  overrides?: readonly CategoryOverride[];
}

// In focus order (spec 4.1: amount → description → payer → date/join →
// split → exchange rate).
export const ENTRY_FIELDS = ['amount', 'description', 'payer', 'date', 'split', 'rate'] as const;
export type EntryField = (typeof ENTRY_FIELDS)[number];

export type EntryError =
  | { field: 'amount'; code: MoneyError; currencyCode: string }
  | { field: 'description'; code: 'EMPTY' | 'TOO_LONG' }
  | { field: 'payer'; code: 'MISSING' | 'BEFORE_JOIN'; date?: LocalDate; participantId?: string }
  | { field: 'date'; code: 'INVALID' | 'BEFORE_START' | 'NOBODY_SHARES' }
  | { field: 'split'; code: 'EMPTY' }
  | { field: 'split'; code: 'BEFORE_JOIN'; participantIds: string[]; key: string }
  | { field: 'rate'; code: MoneyError | 'CONVERTS_TO_ZERO' | 'CONVERTED_TOO_LARGE' };

export type EntryResult =
  | { ok: true; expense: Omit<ExpenseInput, 'expenseId'> }
  | { ok: false; errors: EntryError[]; first: EntryField };

export function emptyEntry(today: LocalDate, payerId: string | null): EntryState {
  return {
    amountText: '',
    paidCurrency: null,
    rateText: '',
    description: '',
    chosenCategoryId: null,
    payerId,
    expenseDate: today,
    splitIds: null,
    preJoinOk: null,
    receiptId: null,
  };
}

// Edit sheet: start from the saved expense — its original amount, currency
// and rate, split mode and category choice (spec 4.1 "Edit rehydrates").
export function entryFromExpense(e: ExpenseInput, ctx?: EntryContext): EntryState {
  const state: EntryState = {
    amountText: amountText(e.originalAmountMinor, e.originalCurrencyCode),
    paidCurrency: e.rateSource === 'MANUAL' ? e.originalCurrencyCode : null,
    rateText: e.rateSource === 'MANUAL' ? e.rateToGroupCurrency : '',
    description: e.description,
    chosenCategoryId: e.categorySource === 'AUTO' ? null : e.categoryId,
    payerId: e.payerParticipantId,
    expenseDate: e.expenseDate,
    splitIds: e.splitMode === 'EXPLICIT_EQUAL' ? [...(e.explicitParticipantIds ?? [])] : null,
    preJoinOk: null,
    receiptId: e.receiptId ?? null,
  };
  // Already confirmed when it was saved.
  return ctx ? { ...state, preJoinOk: preJoinKey(state, ctx) } : state;
}

function amountText(minor: number, code: string): string {
  const exp = currencyExponent(code);
  const s = String(minor).padStart(exp + 1, '0');
  return exp ? `${s.slice(0, -exp)}.${s.slice(-exp)}` : s;
}

// Category shown under the description while typing (spec 4.3).
export function categoryFor(
  state: Pick<EntryState, 'description' | 'chosenCategoryId'>,
  ctx: Pick<EntryContext, 'categories' | 'overrides'>,
) {
  return classify(state.description, {
    explicitCategoryId: state.chosenCategoryId ?? undefined,
    categories: ctx.categories,
    overrides: ctx.overrides,
  });
}

export const paidCurrencyOf = (state: Pick<EntryState, 'paidCurrency'>, ctx: Pick<EntryContext, 'currencyCode'>) =>
  state.paidCurrency ?? ctx.currencyCode;

// People in an explicit split whose sharing starts after the expense date.
export function lateInSplit(state: Pick<EntryState, 'splitIds' | 'expenseDate'>, ctx: EntryContext): string[] {
  if (!state.splitIds || !isLocalDate(state.expenseDate)) return [];
  return ctx.participants
    .filter((p) => state.splitIds!.includes(p.participantId))
    .filter((p) => compareDates(effectiveFrom(p, ctx.accountingStartDate), state.expenseDate) > 0)
    .map((p) => p.participantId)
    .sort();
}

// What the user confirmed: these people, on this date. Changing either asks again.
export function preJoinKey(state: Pick<EntryState, 'splitIds' | 'expenseDate'>, ctx: EntryContext): string | null {
  const late = lateInSplit(state, ctx);
  return late.length ? `${state.expenseDate}|${late.join(',')}` : null;
}

// Live preview under the rate field; null until both numbers parse.
export function conversionPreview(state: EntryState, ctx: EntryContext): string | null {
  const code = paidCurrencyOf(state, ctx);
  if (code === ctx.currencyCode) return null;
  const amount = parseAmountToMinor(state.amountText, code);
  const rate = parseRate(state.rateText);
  if (!amount.ok || !rate.ok) return null;
  const converted = convertMinor(amount.value, code, rate.value, ctx.currencyCode);
  if (!converted.ok) return null;
  return conversionText(
    { originalAmountMinor: amount.value, originalCurrencyCode: code, rateToGroupCurrency: rate.value, convertedGroupAmountMinor: converted.value },
    ctx.currencyCode,
  );
}

// Which messages a change makes stale; the others stay until the next tap.
export function fieldsTouchedBy(patch: Partial<EntryState>): EntryField[] {
  const touched = new Set<EntryField>();
  if ('amountText' in patch) touched.add('amount').add('rate');
  if ('paidCurrency' in patch) touched.add('amount').add('rate');
  if ('rateText' in patch) touched.add('rate');
  if ('description' in patch) touched.add('description');
  if ('payerId' in patch) touched.add('payer');
  if ('expenseDate' in patch) touched.add('date').add('payer').add('split');
  if ('splitIds' in patch || 'preJoinOk' in patch) touched.add('split').add('date');
  return [...touched];
}

export function validateEntry(state: EntryState, ctx: EntryContext, now: number): EntryResult {
  const errors: EntryError[] = [];
  const code = paidCurrencyOf(state, ctx);
  const same = code === ctx.currencyCode;

  const amount = parseAmountToMinor(state.amountText, code);
  if (!amount.ok) errors.push({ field: 'amount', code: amount.error, currencyCode: code });

  const description = state.description.trim();
  if (!description) errors.push({ field: 'description', code: 'EMPTY' });
  else if (description.length > EXPENSE_LIMITS.description) errors.push({ field: 'description', code: 'TOO_LONG' });

  const dateOk = isLocalDate(state.expenseDate);
  if (!dateOk) errors.push({ field: 'date', code: 'INVALID' });
  else if (compareDates(state.expenseDate, ctx.accountingStartDate) < 0) errors.push({ field: 'date', code: 'BEFORE_START' });

  const splitMode: SplitMode = state.splitIds ? 'EXPLICIT_EQUAL' : 'AUTO_ELIGIBLE';
  const shape = {
    expenseId: 'draft',
    expenseDate: state.expenseDate,
    payerParticipantId: state.payerId ?? '',
    splitMode,
    ...(state.splitIds && { explicitParticipantIds: state.splitIds }),
    convertedGroupAmountMinor: 1,
  };
  const dateError = errors.some((e) => e.field === 'date');
  if (!state.payerId) errors.push({ field: 'payer', code: 'MISSING' });
  // A date before the start is the date's problem, not the payer's.
  else if (!dateError) {
    const p = payerError(shape, ctx.participants, ctx.accountingStartDate);
    if (p?.code === 'PAYER_BEFORE_JOIN') {
      errors.push({ field: 'payer', code: 'BEFORE_JOIN', date: p.effectiveFromDate, participantId: p.participantId });
    } else if (p) errors.push({ field: 'payer', code: 'MISSING' });
  }
  if (state.splitIds && !state.splitIds.length) {
    errors.push({ field: 'split', code: 'EMPTY' });
  } else if (!dateError) {
    try {
      splitParticipantIds(shape, ctx.participants, ctx.accountingStartDate);
      const key = preJoinKey(state, ctx);
      if (key && state.preJoinOk !== key) {
        errors.push({ field: 'split', code: 'BEFORE_JOIN', participantIds: lateInSplit(state, ctx), key });
      }
    } catch (e) {
      if (!(e instanceof AllocationFailure)) throw e;
      errors.push(state.splitIds ? { field: 'split', code: 'EMPTY' } : { field: 'date', code: 'NOBODY_SHARES' });
    }
  }

  let rate = '1';
  let converted = amount.ok ? amount.value : 0;
  if (!same) {
    const r = parseRate(state.rateText);
    if (!r.ok) errors.push({ field: 'rate', code: r.error });
    else {
      rate = r.value;
      if (amount.ok) {
        const c = convertMinor(amount.value, code, rate, ctx.currencyCode);
        if (c.ok) converted = c.value;
        else errors.push({ field: 'rate', code: c.error === 'TOO_LARGE' ? 'CONVERTED_TOO_LARGE' : 'CONVERTS_TO_ZERO' });
      }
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
      splitMode,
      ...(state.splitIds && { explicitParticipantIds: [...new Set(state.splitIds)].sort() }),
      originalCurrencyCode: code,
      originalAmountMinor: amount.value,
      originalCurrencyExponent: currencyExponent(code),
      rateToGroupCurrency: rate,
      rateSource: same ? 'SAME_CURRENCY' : 'MANUAL',
      rateEnteredAt: now,
      convertedGroupAmountMinor: converted,
      categoryId: category.categoryId,
      categorySource: state.chosenCategoryId ? 'USER' : 'AUTO',
      ...(state.receiptId && { receiptId: state.receiptId }),
    },
  };
}

const nameOf = (ctx: Pick<EntryContext, 'participants'>, id?: string) =>
  ctx.participants.find((p) => p.participantId === id)?.displayName ?? tr("This person");

function listNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : tr("{0} and {1}", [names.slice(0, -1).join(', '), names[names.length - 1]]);
}

// English until T11 moves copy into i18n resources.
export function entryErrorMessage(e: EntryError, ctx: Pick<EntryContext, 'currencyCode' | 'participants'>): string {
  switch (e.field) {
    case 'amount':
      switch (e.code) {
        case 'EMPTY':
          return tr("Enter how much was paid.");
        case 'INVALID_FORMAT':
          return tr("Use digits only, like 450 or 450.50.");
        case 'NOT_POSITIVE':
          return tr("The amount must be more than zero.");
        case 'TOO_MANY_DECIMALS': {
          const exp = currencyExponent(e.currencyCode);
          return exp ? tr("{0} allows at most {1} digits after the point.", [e.currencyCode, exp]) : tr("{0} has no decimals.", [e.currencyCode]);
        }
        case 'TOO_LARGE':
          return tr("That is more than {0}.", [formatMoney(maxMinor(currencyExponent(e.currencyCode)), e.currencyCode)]);
      }
      break;
    case 'description':
      return e.code === 'EMPTY'
        ? tr("Say what it was for, or tap one of the suggestions.")
        : tr("Keep it under {0} characters.", [EXPENSE_LIMITS.description]);
    case 'payer': {
      if (e.code === 'MISSING') return tr("Choose who paid.");
      const name = nameOf(ctx, e.participantId);
      return tr("{0} joined on {1}. Choose that date or later to make {2} the payer.", [name, dateLabel(e.date!), name]);
    }
    case 'date':
      return e.code === 'BEFORE_START'
        ? tr("This date is before the group started.")
        : e.code === 'NOBODY_SHARES'
          ? tr("Nobody shares expenses on this date yet.")
          : tr("Choose a valid date.");
    case 'split':
      if (e.code === 'EMPTY') return tr("Choose at least one person to split with.");
      return tr("This cost is before {0} joined. Include them anyway?", [listNames(e.participantIds.map((id) => nameOf(ctx, id)))]);
    case 'rate':
      switch (e.code) {
        case 'EMPTY':
          return tr("Enter the rate: how many {0} one unit was worth.", [ctx.currencyCode]);
        case 'INVALID_FORMAT':
          return tr("Type the rate as a number, like 83.2. Your entry is kept.");
        case 'NOT_POSITIVE':
          return tr("The rate must be more than zero.");
        case 'TOO_MANY_DECIMALS':
          return tr("Use at most 10 digits after the point.");
        case 'TOO_LARGE':
          return tr("That rate is too large.");
        case 'CONVERTS_TO_ZERO':
          return tr("At this rate the amount is less than the smallest {0} unit.", [ctx.currencyCode]);
        case 'CONVERTED_TOO_LARGE':
          return tr("At this rate the amount is more than {0}.", [formatMoney(maxMinor(currencyExponent(ctx.currencyCode)), ctx.currencyCode)]);
      }
  }
  return '';
}
