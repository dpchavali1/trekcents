import { conversionText, formatMoney } from '../../i18n/money';
import { tr } from '../../i18n/core';
// The "Add an expense" card as pure data (spec 2.4, 2.5, 12.1): the screen
// keeps this state, this module validates it and builds the expense. No
// financial arithmetic happens in components.
import { allocate, eligibilityDate, effectiveFrom, isShareMode, payerError, splitParticipantIds, AllocationFailure, type Expense, type Participant, type PayerContribution, type ShareMode, type SplitMode } from '../../domain/allocate';
import { classify, type Category, type CategoryOverride } from '../../domain/categories';
import { currencyExponent } from '../../domain/currencies';
import { compareDates, isLocalDate, type LocalDate } from '../../domain/dates';
import { EXPENSE_LIMITS } from '../../domain/expenseCommands';
import { convertMinor, maxMinor, minorToDecimalString, parseAmountToMinor, parseRate, type MoneyError } from '../../domain/money';
import type { ExpenseInput } from '../../data/repo';
import { dateLabel } from '../format';
import type { ItemDraft } from './itemizeForm';
import { namedByShares, percentText, shareTexts, summarizeShares } from './shareSplit';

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
  // Set when several people paid (advancedSplits): what each typed, in the paid currency; blank or "0" meaning they
  // did not pay. payerId is then only the fallback shown before the amounts add up.
  payerTexts: Record<string, string> | null;
  expenseDate: LocalDate;
  // null = everyone sharing on the date (AUTO_ELIGIBLE); else an explicit set.
  splitIds: string[] | null;
  // Set for a split by amounts, percentages or shares (advancedSplits); splitIds is then unused. shareTexts holds
  // what was typed per participant id, blank or "0" meaning not in the split.
  shareMode: ShareMode | null;
  shareTexts: Record<string, string>;
  // Set while the split was made "By item" (receipt itemization): the rows behind shareTexts, kept only while this
  // form is open and never saved (decision 5). Any other split choice clears it.
  itemDraft?: ItemDraft | null;
  // The "Include them anyway?" answer for people in an explicit split who
  // had not joined by the date (spec 3.3); see preJoinKey.
  preJoinOk: string | null;
  receiptId: string | null;
  // What was pre-filled from the user's own history (merchant memory), not typed. The "Suggested" tag shows only
  // while the field still holds that value; changing it removes the tag. Never saved.
  suggested?: { categoryId?: string; splitIds?: string[] };
}

export interface EntryContext {
  groupId: string;
  currencyCode: string;
  accountingStartDate: LocalDate;
  timeZone?: string; // the group's, for showing when a late entry was added
  participants: readonly Participant[];
  categories?: readonly Category[];
  overrides?: readonly CategoryOverride[];
}

// In on-screen order, which is also focus order for the first problem: the rate sits under the amount it converts,
// and the date follows the split (UX phase 3: amount, description, payer and split first).
export const ENTRY_FIELDS = ['amount', 'rate', 'description', 'payer', 'split', 'date'] as const;
export type EntryField = (typeof ENTRY_FIELDS)[number];

export type EntryError =
  | { field: 'amount'; code: MoneyError; currencyCode: string }
  | { field: 'description'; code: 'EMPTY' | 'TOO_LONG' }
  | { field: 'payer'; code: 'MISSING' | 'BEFORE_JOIN'; date?: LocalDate; participantId?: string }
  | { field: 'payer'; code: 'BAD_AMOUNTS'; participantIds: string[] }
  | { field: 'payer'; code: 'PAYERS_SUM'; remaining: bigint; currencyCode: string }
  | { field: 'date'; code: 'INVALID' | 'BEFORE_START' | 'NOBODY_SHARES' }
  | { field: 'split'; code: 'EMPTY' }
  | { field: 'split'; code: 'BAD_SHARES'; mode: ShareMode; participantIds: string[] }
  | { field: 'split'; code: 'SHARES_SUM'; mode: 'EXACT' | 'PERCENT'; remaining: bigint; currencyCode: string }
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
    payerTexts: null,
    expenseDate: today,
    splitIds: null,
    shareMode: null,
    shareTexts: {},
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
    payerTexts: e.payerContributions
      ? Object.fromEntries(e.payerContributions.map((c) => [c.participantId, minorToDecimalString(c.amountMinor, e.originalCurrencyCode)]))
      : null,
    expenseDate: e.expenseDate,
    splitIds: e.splitMode === 'EXPLICIT_EQUAL' ? [...(e.explicitParticipantIds ?? [])] : null,
    shareMode: isShareMode(e.splitMode) ? e.splitMode : null,
    shareTexts: isShareMode(e.splitMode) ? shareTexts(e.splitMode, e.splitShares ?? [], e.originalCurrencyCode) : {},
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

/** Which fields still hold a value that came from memory rather than from the user. */
export function suggestedTags(state: Pick<EntryState, 'suggested' | 'chosenCategoryId' | 'splitIds' | 'shareMode'>) {
  const s = state.suggested;
  return {
    category: !!s?.categoryId && state.chosenCategoryId === s.categoryId,
    split: !!s?.splitIds && !state.shareMode && !!state.splitIds
      && state.splitIds.length === s.splitIds.length && s.splitIds.every((id) => state.splitIds!.includes(id)),
  };
}

export const paidCurrencyOf = (state: Pick<EntryState, 'paidCurrency'>, ctx: Pick<EntryContext, 'currencyCode'>) =>
  state.paidCurrency ?? ctx.currencyCode;

type SplitDraft = Pick<EntryState, 'splitIds' | 'shareMode' | 'shareTexts' | 'expenseDate'>;

// Who an explicit or share split names; null for everyone sharing on the date.
export const namedInDraft = (state: Omit<SplitDraft, 'expenseDate'>) =>
  state.shareMode ? namedByShares(state.shareTexts) : state.splitIds;

// People in an explicit or share split whose sharing starts after the expense date.
export function lateInSplit(state: SplitDraft, ctx: EntryContext): string[] {
  const named = namedInDraft(state);
  if (!named || !isLocalDate(state.expenseDate)) return [];
  return ctx.participants
    .filter((p) => named.includes(p.participantId))
    .filter((p) => compareDates(effectiveFrom(p, ctx.accountingStartDate), eligibilityDate(state.expenseDate, ctx.accountingStartDate)) > 0)
    .map((p) => p.participantId)
    .sort();
}

// What the user confirmed: these people, on this date. Changing either asks again.
export function preJoinKey(state: SplitDraft, ctx: EntryContext): string | null {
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
  // Exact amounts must add up to the amount, so it also touches the split.
  if ('amountText' in patch) touched.add('amount').add('rate').add('split').add('payer');
  if ('paidCurrency' in patch) touched.add('amount').add('rate').add('split').add('payer');
  if ('rateText' in patch) touched.add('rate');
  if ('description' in patch) touched.add('description');
  if ('payerId' in patch || 'payerTexts' in patch) touched.add('payer');
  if ('expenseDate' in patch) touched.add('date').add('payer').add('split');
  if ('splitIds' in patch || 'shareMode' in patch || 'shareTexts' in patch || 'preJoinOk' in patch) touched.add('split').add('date');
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

  // A date before the group started is allowed: it is a late entry, and the reported date is the save time.
  const dateOk = isLocalDate(state.expenseDate);
  if (!dateOk) errors.push({ field: 'date', code: 'INVALID' });

  const mode = state.shareMode;
  const splitMode: SplitMode = mode ?? (state.splitIds ? 'EXPLICIT_EQUAL' : 'AUTO_ELIGIBLE');
  const shares = mode ? summarizeShares(mode, state.shareTexts, amount.ok ? amount.value : null, code) : null;
  const paid = payersOf(state, amount.ok ? amount.value : null, code);
  const shape = {
    expenseId: 'draft',
    expenseDate: state.expenseDate,
    payerParticipantId: paid.payerId ?? '',
    ...(paid.contributions && { payerContributions: paid.contributions }),
    splitMode,
    ...(!mode && state.splitIds && { explicitParticipantIds: state.splitIds }),
    ...(shares && { splitShares: shares.shares }),
    originalAmountMinor: amount.ok ? amount.value : 0,
    convertedGroupAmountMinor: 1,
  };
  const dateError = errors.some((e) => e.field === 'date');
  if (paid.bad.length) errors.push({ field: 'payer', code: 'BAD_AMOUNTS', participantIds: paid.bad });
  else if (!paid.payerId) errors.push({ field: 'payer', code: 'MISSING' });
  else if (paid.remaining) errors.push({ field: 'payer', code: 'PAYERS_SUM', remaining: paid.remaining, currencyCode: code });
  // A date before the start is the date's problem, not the payer's.
  else if (!dateError) {
    const p = payerError(shape, ctx.participants, ctx.accountingStartDate);
    if (p?.code === 'PAYER_BEFORE_JOIN') {
      errors.push({ field: 'payer', code: 'BEFORE_JOIN', date: p.effectiveFromDate, participantId: p.participantId });
    } else if (p) errors.push({ field: 'payer', code: 'MISSING' });
  }
  if (shares?.bad.length) {
    errors.push({ field: 'split', code: 'BAD_SHARES', mode: mode!, participantIds: shares.bad });
  } else if (shares && !shares.shares.length) {
    errors.push({ field: 'split', code: 'EMPTY' });
  } else if (shares && (mode === 'EXACT' || mode === 'PERCENT') && shares.remaining !== null && shares.remaining !== 0n) {
    errors.push({ field: 'split', code: 'SHARES_SUM', mode, remaining: shares.remaining, currencyCode: code });
  } else if (!mode && state.splitIds && !state.splitIds.length) {
    errors.push({ field: 'split', code: 'EMPTY' });
  } else if (!dateError && !(mode === 'EXACT' && !amount.ok)) {
    try {
      splitParticipantIds(shape, ctx.participants, ctx.accountingStartDate);
      const key = preJoinKey(state, ctx);
      if (key && state.preJoinOk !== key) {
        errors.push({ field: 'split', code: 'BEFORE_JOIN', participantIds: lateInSplit(state, ctx), key });
      }
    } catch (e) {
      if (!(e instanceof AllocationFailure)) throw e;
      errors.push(mode || state.splitIds ? { field: 'split', code: 'EMPTY' } : { field: 'date', code: 'NOBODY_SHARES' });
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
      payerParticipantId: paid.payerId!,
      ...(paid.contributions && { payerContributions: paid.contributions }),
      splitMode,
      ...(!mode && state.splitIds && { explicitParticipantIds: [...new Set(state.splitIds)].sort() }),
      ...(shares && { splitShares: shares.shares }),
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

// Who paid, from the single payer or the typed payments. `remaining` is what is still unpaid in minor units of the paid
// currency (0n while the amount doesn't parse). The canonical form the server wants: zero payments dropped, sorted,
// two or more payers (one is just payerParticipantId), and the largest payer first in a tie by lowest id.
export function payersOf(state: Pick<EntryState, 'payerId' | 'payerTexts'>, amountMinor: number | null, currencyCode: string) {
  if (!state.payerTexts) return { payerId: state.payerId, contributions: null, bad: [] as string[], remaining: 0n };
  const s = summarizeShares('EXACT', state.payerTexts, amountMinor, currencyCode);
  const contributions: PayerContribution[] = s.shares.map((x) => ({ participantId: x.participantId, amountMinor: Number(x.value) }));
  const largest = contributions.reduce<PayerContribution | null>((m, c) => (!m || c.amountMinor > m.amountMinor ? c : m), null);
  return {
    payerId: largest?.participantId ?? null,
    contributions: contributions.length > 1 ? contributions : null,
    bad: s.bad,
    remaining: s.remaining ?? 0n,
  };
}

// The live line under typed payments, and the error when they don't add up.
export function payerRemainderText(remaining: bigint, currencyCode: string): string {
  if (remaining === 0n) return tr("All of it is paid.");
  const v = formatMoney(Number(remaining < 0n ? -remaining : remaining), currencyCode);
  return remaining > 0n ? tr("{0} is still to be paid by someone.", [v]) : tr("That is {0} more than the total.", [v]);
}

const nameOf = (ctx: Pick<EntryContext, 'participants'>, id?: string) =>
  ctx.participants.find((p) => p.participantId === id)?.displayName ?? tr("This person");

export function listNames(names: string[]): string {
  return names.length <= 1 ? names.join('') : tr("{0} and {1}", [names.slice(0, -1).join(', '), names[names.length - 1]]);
}

// The live line under typed shares, and the error when they don't add up. `remaining` as from summarizeShares.
export function shareRemainderText(mode: 'EXACT' | 'PERCENT', remaining: bigint, currencyCode: string): string {
  if (remaining === 0n) return tr("All of it is split.");
  const abs = remaining < 0n ? -remaining : remaining;
  const v = mode === 'EXACT' ? formatMoney(Number(abs), currencyCode) : `${percentText(abs)}%`;
  return remaining > 0n ? tr("{0} is still to be split.", [v]) : tr("That is {0} more than the total.", [v]);
}

// English until T11 moves copy into i18n resources.
export function entryErrorMessage(e: EntryError, ctx: Pick<EntryContext, 'currencyCode' | 'participants'>): string {
  switch (e.field) {
    case 'amount':
      switch (e.code) {
        case 'EMPTY':
          return tr("Enter how much was paid.");
        case 'INVALID_FORMAT':
          return tr("Use digits, with a point for decimals, like 450 or 1,250.50.");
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
      if (e.code === 'BAD_AMOUNTS') return tr("Check the amount {0} paid.", [listNames(e.participantIds.map((id) => nameOf(ctx, id)))]);
      if (e.code === 'PAYERS_SUM') return payerRemainderText(e.remaining, e.currencyCode);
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
      if (e.code === 'BAD_SHARES') {
        const names = listNames(e.participantIds.map((id) => nameOf(ctx, id)));
        return e.mode === 'EXACT'
          ? tr("Check the amount for {0}.", [names])
          : e.mode === 'PERCENT'
            ? tr("Check the percentage for {0}: at most 100, like 12.5.", [names])
            : tr("Check the shares for {0}: whole numbers, like 1 or 2.", [names]);
      }
      if (e.code === 'SHARES_SUM') return shareRemainderText(e.mode, e.remaining, e.currencyCode);
      return tr("This cost is before {0} joined. Include them anyway?", [listNames(e.participantIds.map((id) => nameOf(ctx, id)))]);
    case 'rate':
      switch (e.code) {
        case 'EMPTY':
          return tr("Enter the rate: how many {0} one unit was worth.", [ctx.currencyCode]);
        case 'INVALID_FORMAT':
          return tr("Type the rate as a number, like 0.012. Your entry is kept.");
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

// What each person's share comes to in the group currency, in split order ("Asha ₹300.00", "Balu ₹300.00"), or null
// while the entry is not yet valid. A preview only: saving re-validates and the ledger allocates the same way. The
// clock only stamps the rate, so none is needed here.
export function splitPreview(state: EntryState, ctx: EntryContext): { name: string; amount: string }[] | null {
  const r = validateEntry(state, ctx, 0);
  if (!r.ok) return null;
  try {
    const shares = allocate({ ...r.expense, expenseId: '' } as Expense, ctx.participants, ctx.accountingStartDate);
    return [...shares]
      .filter(([, minor]) => minor > 0)
      .map(([id, minor]) => ({
        name: ctx.participants.find((p) => p.participantId === id)?.displayName ?? tr("This person"),
        amount: formatMoney(minor, ctx.currencyCode),
      }));
  } catch {
    return null;
  }
}
