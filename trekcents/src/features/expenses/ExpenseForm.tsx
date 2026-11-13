import { tr } from '../../i18n/index';
import { BillTotalNote } from './BillTotalNote';
import type { BillCheck } from './useBillTotal';
// Fields shared by the "Add an expense" card and the edit sheet (spec 2.4).
// State and validation live in ./entryForm; this only renders them.
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { AccessibilityInfo, Platform, Pressable, Text, View, type HostInstance, type TextInputInstance } from 'react-native';
import { Icon, type IconName } from '../../components/Icon';
import { Chip, ChipRow, ErrorText, Field, FieldLabel, Notice } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { isShareMode, type PayerContribution, type SplitShare } from '../../domain/allocate';
import type { Category } from '../../domain/categories';
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import type { ParticipantDoc } from '../../domain/schema';
import type { QuickPick } from '../../domain/quickpicks';
import { TOUCH, type as fontSize, leading, useTheme, space, radius, tabularNums } from '../../theme';
import { formatMoney } from '../../i18n/money';
import { invertRate } from '../../domain/money';
import { dateLabel, dayLabel, shiftDate } from '../format';
import {
  categoryFor,
  suggestedTags,
  conversionPreview,
  entryErrorMessage,
  paidCurrencyOf,
  splitPreview,
  type EntryContext,
  type EntryError,
  type EntryField,
  type EntryState,
} from './entryForm';
import { summarizeShares } from './shareSplit';

export interface ExpenseFormHandle {
  focus(field: EntryField): void;
}

const SYMBOL: Record<string, string> = { INR: '₹', EUR: '€', GBP: '£' };
// Names shown in the split preview before "+N".
const PREVIEW_NAMES = 6;

export function categoryLabel(id: string, categories?: readonly Category[]): string {
  return (BUILT_IN_CATEGORIES.find((c) => c.id === id) ? tr(BUILT_IN_CATEGORIES.find((c) => c.id === id)!.label) : categories?.find((c) => c.categoryId === id)?.label ?? id);
}

// A quick pick's text in the app language: what the chip shows is what the tap writes into the description.
// Recent descriptions and custom categories are the user's own words and stay as typed.
export function quickPickText(q: QuickPick): string {
  return q.kind !== 'RECENT' && BUILT_IN_CATEGORIES.some(c => c.id === q.categoryId) ? tr(q.label) : q.label;
}

// "Everyone sharing on this date" or the chosen names.
export function splitLabel(ids: readonly string[] | null | undefined, people: readonly { participantId: string; displayName: string }[]) {
  if (!ids) return tr("Everyone sharing on this date");
  const names = people.filter((p) => ids.includes(p.participantId)).map((p) => p.displayName);
  return names.length ? tr("Only {0}", [names.join(', ')]) : tr("Nobody chosen");
}

// Any saved split: the equal labels above, or each person's amount, percentage or shares ("Asha ₹300.00, Balu ₹150.00").
export function splitLabelOf(
  d: { splitMode?: string; explicitParticipantIds?: readonly string[]; splitShares?: readonly SplitShare[] | null; originalCurrencyCode?: string },
  people: readonly { participantId: string; displayName: string }[],
) {
  if (!d.splitMode || !isShareMode(d.splitMode)) return splitLabel(d.splitMode === 'EXPLICIT_EQUAL' ? d.explicitParticipantIds : null, people);
  const mode = d.splitMode;
  const parts = (d.splitShares ?? []).map((s) => {
    const name = people.find((p) => p.participantId === s.participantId)?.displayName ?? tr("This person");
    if (mode === 'EXACT') return `${name} ${formatMoney(Number(s.value), d.originalCurrencyCode ?? '')}`;
    if (mode === 'PERCENT') return `${name} ${s.value}%`;
    return s.value === 1 ? tr("{0} 1 share", [name]) : tr("{0} {1} shares", [name, s.value]);
  });
  return parts.length ? parts.join(', ') : tr("Nobody chosen");
}

// Who paid: one name, or each payer's amount in the paid currency ("Asha ₹400.00, Balu ₹600.00").
export function payerLabelOf(
  d: { payerParticipantId: string; payerContributions?: readonly PayerContribution[] | null; originalCurrencyCode?: string },
  people: readonly { participantId: string; displayName: string }[],
) {
  const name = (id: string) => people.find((p) => p.participantId === id)?.displayName ?? tr("This person");
  if (!d.payerContributions?.length) return name(d.payerParticipantId);
  return d.payerContributions.map((c) => `${name(c.participantId)} ${formatMoney(c.amountMinor, d.originalCurrencyCode ?? '')}`).join(', ');
}

export const ExpenseForm = forwardRef<
  ExpenseFormHandle,
  {
    state: EntryState;
    onChange: (patch: Partial<EntryState>) => void;
    errors: readonly EntryError[];
    ctx: EntryContext;
    payers: readonly ParticipantDoc[];
    today: string;
    quickPicks?: { visible: readonly QuickPick[]; moreCount: number; onMore: () => void };
    onChangeCategory: () => void;
    onPickCurrency: () => void;
    onChangeSplit: () => void;
    onSeveralPayers: () => void;
    photo?: { attached: boolean; onAdd: () => void; onRemove: () => void; bill?: BillCheck; duplicate?: { description: string } | null; onScan?: () => void; scanResult?: React.ReactNode };
    // Recurring template editor: one payer, an equal split, the group currency, no photo; the date is the first one.
    equalOnly?: boolean;
    // Shared-screenshot fields we are unsure of: the note shows only while the field still holds the value we read.
    // Another expense with the same amount, day and place: a warning only.
    possibleDuplicate?: { description: string; date: string } | null;
    uncertain?: { amount?: { value: string; hint: string }; description?: { value: string; hint: string } };
    testID?: string;
  }
>(function ExpenseForm({ state, onChange, errors, ctx, payers, today, quickPicks, onChangeCategory, onPickCurrency, onChangeSplit, onSeveralPayers, photo, uncertain, possibleDuplicate, equalOnly = false, testID = 'entry' }, ref) {
  const t = useTheme();
  const amountRef = useRef<TextInputInstance>(null);
  const descriptionRef = useRef<TextInputInstance>(null);
  const payerRef = useRef<HostInstance>(null);
  const dateRef = useRef<HostInstance>(null);
  const splitRef = useRef<HostInstance>(null);
  const rateRef = useRef<TextInputInstance>(null);
  const [iosPicker, setIosPicker] = useState(false);
  const openDatePicker = () => {
    if (Platform.OS !== 'android') return setIosPicker(true);
    DateTimePickerAndroid.open({ value: toDate(state.expenseDate), mode: 'date', onChange: (e, d) => { if (e.type === 'set' && d) onChange({ expenseDate: fromDate(d) }); } });
  };

  useImperativeHandle(ref, () => ({
    focus(field) {
      if (field === 'amount') amountRef.current?.focus();
      else if (field === 'description') descriptionRef.current?.focus();
      else if (field === 'rate') rateRef.current?.focus();
      else {
        const target = field === 'payer' ? payerRef.current : field === 'split' ? splitRef.current : dateRef.current;
        if (target) AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
      }
    },
  }));

  const errorOf = <F extends EntryField>(field: F) =>
    errors.find((x): x is Extract<EntryError, { field: F }> => x.field === field);
  const err = (field: EntryField) => {
    const e = errorOf(field);
    return e ? entryErrorMessage(e, ctx) : null;
  };
  const category = categoryFor(state, ctx);
  const tags = suggestedTags(state);
  const paid = paidCurrencyOf(state, ctx);
  const preview = conversionPreview(state, ctx);
  const payerErr = errorOf('payer');
  // Several payers requires both the advanced-split reader/writer and its own rollout flag; an existing multi-payer expense stays editable.
  useFeatures();
  const several = !equalOnly && ((isEnabled('advancedSplits') && isEnabled('multiplePayers')) || state.payerTexts !== null);
  const payments = state.payerTexts
    ? summarizeShares('EXACT', state.payerTexts, null, paid).shares.map((x) => ({ participantId: x.participantId, amountMinor: Number(x.value) }))
    : null;
  const splitErr = errorOf('split');
  // Readable split preview once the entry is valid; skipped where the split row already shows each amount in this currency.
  const shares = state.shareMode === 'EXACT' && paid === ctx.currencyCode ? null : splitPreview(state, ctx);
  // A date problem (its own error, or a payer who joined later) opens the options so the fix is in view.
  const [moreOpen, setMoreOpen] = useState(false);
  const optionsOpen = moreOpen || !!errorOf('date') || (!!payerErr && 'date' in payerErr && !!payerErr.date);
  const optionsSummary = `${dayLabel(state.expenseDate, today)} · ${categoryLabel(category.categoryId, ctx.categories)}`;

  return (
    <View style={{ gap: 14 }}>
      <Field
        ref={amountRef}
        label={tr("Amount ({0})", [paid])}
        prefix={SYMBOL[paid] ?? paid}
        value={state.amountText}
        onChangeText={(amountText) => onChange({ amountText })}
        keyboardType="decimal-pad"
        placeholder="0.00"
        error={err('amount')}
        hint={uncertain?.amount && state.amountText === uncertain.amount.value ? uncertain.amount.hint : null}
        testID={`${testID}-amount`}
        style={[{ fontSize: fontSize.heading, fontWeight: '700' }, tabularNums]}
        trailing={equalOnly ? null : (
          // The currency sits beside the amount it belongs to; another currency opens the rate fields below.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("Paid in {0}. Change currency", [paid])}
            onPress={onPickCurrency}
            hitSlop={4}
            testID={`${testID}-currency`}
            style={{ minHeight: TOUCH, minWidth: TOUCH, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, marginRight: -6, paddingHorizontal: 6 }}
          >
            <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: '700' }}>{paid}</Text>
            <Icon name="chevronDown" color={t.accent} size={18} />
          </Pressable>
        )}
      />
      {paid === ctx.currencyCode ? null : (
        <View style={{ gap: 6, marginTop: -4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
            <Chip label={tr("Use {0}", [ctx.currencyCode])} onPress={() => onChange({ paidCurrency: null, rateText: '' })} testID={`${testID}-currency-reset`} />
          </View>
          <Field
            ref={rateRef}
            label={tr("Rate: 1 {0} = how many {1}?", [paid, ctx.currencyCode])}
            value={state.rateText}
            onChangeText={(rateText) => onChange({ rateText })}
            keyboardType="decimal-pad"
            error={err('rate')}
            testID={`${testID}-rate`}
          />
          <Chip
            label={tr("Flip: I know 1 {0} = ? {1}", [ctx.currencyCode, paid])}
            onPress={() => {
              const inv = invertRate(state.rateText);
              if (inv.ok) onChange({ rateText: inv.value });
            }}
            testID={`${testID}-rate-flip`}
          />
          <Text style={{ color: t.ink2, fontSize: fontSize.small }} testID={`${testID}-conversion`}>
            {preview ??
              tr("Type the rate you were charged. Totals stay in {0}; this rate is saved with the expense and never changes later.", [ctx.currencyCode])}
          </Text>
        </View>
      )}
      {/* Right under the amount (ux H3): a scan fills the amount, so it comes before the fields it would overwrite. */}
      {!photo ? null : photo.attached ? (
        <>
          <Row label={tr("Bill photo")} value={tr("Attached")} action={tr("Remove")} actionLabel={tr("Remove bill photo")} onPress={photo.onRemove} testID={`${testID}-photo-remove`} />
          {photo.duplicate ? <Notice tone="warn">{tr("This photo is already on “{0}”.", [photo.duplicate.description])}</Notice> : null}
        </>
      ) : (
        // Where a scan is offered (Add expense) it replaces the photo-only chip: scanning also lets you keep the photo.
        <ChipRow>
          {photo.onScan
            ? <Chip label={tr("Scan bill")} icon="receipt" onPress={photo.onScan} testID={`${testID}-scan`} />
            : <Chip label={tr("Add a bill photo")} icon="camera" onPress={photo.onAdd} testID={`${testID}-photo`} />}
        </ChipRow>
      )}
      {photo?.scanResult ?? null}
      {photo?.bill ? <BillTotalNote check={photo.bill} amountText={state.amountText} currency={paid} canUse={!state.itemDraft} onUse={(amountText) => onChange({ amountText })} /> : null}

      <Field
        ref={descriptionRef}
        label={tr("What was it for?")}
        value={state.description}
        onChangeText={(description) => onChange({ description })}
        placeholder={tr("Dinner, petrol, tickets…")}
        error={err('description')}
        hint={uncertain?.description && state.description === uncertain.description.value ? uncertain.description.hint : null}
        testID={`${testID}-description`}
        maxLength={120}
      />
      {possibleDuplicate ? <Notice tone="warn">{tr("This looks like “{0}” on {1}, which is already in this group. Save only if it is a different purchase.", [possibleDuplicate.description || tr("another expense"), possibleDuplicate.date])}</Notice> : null}

      {quickPicks ? (
        <View style={{ gap: space.sm }}>
          <FieldLabel>{tr("Or tap one")}</FieldLabel>
          <ChipRow>
            {quickPicks.visible.map((q) => {
              const text = quickPickText(q);
              return (
                <Chip
                  key={`${q.kind}-${q.label}`}
                  label={text}
                  selected={state.description === text && state.chosenCategoryId === q.categoryId}
                  // Prefills, stays editable (AT-018).
                  onPress={() => onChange({ description: text, chosenCategoryId: q.categoryId })}
                  testID={`${testID}-pick-${q.label}`}
                />
              );
            })}
            {quickPicks.moreCount ? (
              <Chip label={tr("More ({0})", [quickPicks.moreCount])} onPress={quickPicks.onMore} testID={`${testID}-more`} />
            ) : null}
          </ChipRow>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <View ref={payerRef} accessible accessibilityRole="header" accessibilityLabel={err('payer') ? tr("Who paid. {0}", [err('payer')]) : tr("Who paid")}>
          <FieldLabel>{tr("Who paid")}</FieldLabel>
        </View>
        <ChipRow>
          {payers.map((p) => (
            <Chip
              key={p.participantId}
              label={p.displayName}
              selected={!state.payerTexts && state.payerId === p.participantId}
              onPress={() => onChange({ payerId: p.participantId, payerTexts: null })}
              testID={`${testID}-payer-${p.participantId}`}
            />
          ))}
          {several ? <Chip label={tr("Several people")} selected={!!state.payerTexts} onPress={onSeveralPayers} testID={`${testID}-payer-several`} /> : null}
        </ChipRow>
        {state.payerTexts ? (
          <Row
            label={tr("Paid")}
            value={payments?.length ? payerLabelOf({ payerParticipantId: '', payerContributions: payments, originalCurrencyCode: paid }, ctx.participants) : tr("Nobody chosen")}
            action={tr("Change")}
            actionLabel={tr("Change who paid")}
            onPress={onSeveralPayers}
            testID={`${testID}-payers`}
          />
        ) : null}
        {payerErr ? <ErrorText>{err('payer')}</ErrorText> : null}
        {payerErr?.code === 'BEFORE_JOIN' && payerErr.date ? (
          // "Change date" (spec 3.3); "choose another payer" is the chips above.
          <Chip label={tr("Use {0}", [dateLabel(payerErr.date)])} onPress={() => onChange({ expenseDate: payerErr.date! })} testID={`${testID}-payer-use-date`} />
        ) : null}
      </View>

      <View ref={splitRef} style={{ gap: 6 }} accessible={false}>
        <Row label={tr("Split")} value={(state.shareMode
          ? splitLabelOf({ splitMode: state.shareMode, splitShares: summarizeShares(state.shareMode, state.shareTexts, null, paidCurrencyOf(state, ctx)).shares, originalCurrencyCode: paidCurrencyOf(state, ctx) }, ctx.participants)
          : splitLabel(state.splitIds, ctx.participants)) + (tags.split ? ` · ${tr("Suggested")}` : '')} action={tr("Change")} actionLabel={tr("Change split")} onPress={onChangeSplit} testID={`${testID}-split`} />
        {shares?.length ? (
          <Text style={{ color: t.ink2, fontSize: fontSize.small }} testID={`${testID}-split-preview`}>
            {tr("Each share: {0}", [shares.slice(0, PREVIEW_NAMES).map((s) => `${s.name} ${s.amount}`).join(' · ') + (shares.length > PREVIEW_NAMES ? ` · +${shares.length - PREVIEW_NAMES}` : '')])}
          </Text>
        ) : null}
        {splitErr ? <ErrorText>{err('split')}</ErrorText> : null}
        {splitErr?.code === 'BEFORE_JOIN' ? (
          <Chip label={tr("Include them anyway")} onPress={() => onChange({ preJoinOk: splitErr.key })} testID={`${testID}-split-confirm`} />
        ) : null}
      </View>

      {/* Date and category sit behind "More options"; collapsed, it still names both current values, so nothing set is hidden. */}
      <Pressable
        onPress={() => setMoreOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: optionsOpen }}
        accessibilityLabel={optionsOpen ? tr("More options") : tr("More options: {0}", [optionsSummary])}
        testID={`${testID}-options`}
        style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, minHeight: TOUCH }}
      >
        <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: '700' }}>{tr("More options")}</Text>
        {optionsOpen ? null : <Text style={{ color: t.ink, fontSize: fontSize.body, flexGrow: 1, flexShrink: 1 }} testID={`${testID}-options-summary`}>{optionsSummary}</Text>}
        <View style={optionsOpen ? { transform: [{ rotate: '180deg' }] } : undefined}><Icon name="chevronDown" color={t.ink2} /></View>
      </Pressable>
      {optionsOpen ? (
        <>
        <View style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.xs }}>
            <FieldLabel style={{ flexGrow: 1 }}>{equalOnly ? tr("First date") : tr("Date")}</FieldLabel>
            <StepButton label={tr("Previous day")} icon="chevronLeft" onPress={() => onChange({ expenseDate: shiftDate(state.expenseDate, -1) })} testID={`${testID}-date-prev`} />
            <Pressable ref={dateRef} onPress={openDatePicker} accessibilityRole="button" accessibilityLabel={tr("Date, {0}", [dayLabel(state.expenseDate, today)])} hitSlop={8} testID={`${testID}-date-pick`}>
              <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', minWidth: 96, textAlign: 'center', textDecorationLine: 'underline' }} testID={`${testID}-date`}>
                {dayLabel(state.expenseDate, today)}
              </Text>
            </Pressable>
            <StepButton label={tr("Next day")} icon="chevronRight" onPress={() => onChange({ expenseDate: shiftDate(state.expenseDate, 1) })} testID={`${testID}-date-next`} />
          </View>
          {iosPicker ? <DateTimePicker value={toDate(state.expenseDate)} mode="date" display="inline" onChange={(_, d) => { setIosPicker(false); if (d) onChange({ expenseDate: fromDate(d) }); }} /> : null}
          {err('date') ? <ErrorText>{err('date')}</ErrorText> : null}
        </View>

        <Row label={tr("Category")} value={categoryLabel(category.categoryId, ctx.categories) + (tags.category ? ` · ${tr("Suggested")}` : '')} action={tr("Change")} actionLabel={tr("Change category")} onPress={onChangeCategory} testID={`${testID}-category`} />
        </>
      ) : null}
    </View>
  );
});

// ui.md #12: the label sits above (the shared FieldLabel, no colon), the value and its action on one line below.
// `actionLabel` is a whole translated phrase: building it by lowercasing the label breaks in Hindi and Telugu.
function Row({ label, value, action, actionLabel, onPress, testID }: { label: string; value: string; action?: string; actionLabel?: string; onPress?: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ gap: 0 }}>
      <FieldLabel>{label}</FieldLabel>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, minHeight: TOUCH }}>
        <Text style={{ color: t.ink, fontSize: fontSize.body, lineHeight: leading.body, flexGrow: 1, flexShrink: 1 }}>{value}</Text>
        {action && onPress ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={actionLabel ?? action}
            onPress={onPress}
            testID={testID}
            style={{ minHeight: TOUCH, minWidth: TOUCH, justifyContent: 'center', paddingHorizontal: space.sm }}
          >
            <Text style={{ color: t.accent, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: '700' }}>{action}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

// LocalDate ('YYYY-MM-DD') <-> a Date at local midnight, which is what the native picker works in.
const toDate = (d: string) => { const [y, m, day] = d.split('-').map(Number); return new Date(y, m - 1, day); };
const fromDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function StepButton({ label, icon, onPress, testID }: { label: string; icon: IconName; onPress: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, borderWidth: 1, borderColor: t.lineStrong, backgroundColor: t.surface }}
    >
      <Icon name={icon} color={t.ink} />
    </Pressable>
  );
}
