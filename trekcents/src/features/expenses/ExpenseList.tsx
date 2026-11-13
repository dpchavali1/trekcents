import { tr } from '../../i18n/index';
// "All expenses", latest first (spec 2.4). Each row shows its own sync
// state; deletions still waiting to upload stay visible as such.
// The rows are the bulk of a group screen, so the feed is the screen's scroller: one virtualized list whose
// header and footer carry the rest of the screen. Only rows near the viewport are mounted, and a row re-renders
// only when its own expense changes, not on every keystroke in the search field.
import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type FlatListProps, type ListRenderItem } from 'react-native';
import { KeyboardAwareList } from '../../components/keyboard';
import { StatusBadge } from '../../components/StatusBadge';
import { Amount, Body, Button, Chip, ChipRow, Field, Heading, HIDDEN_AMOUNT } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import { conversionText, formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { TOUCH, type as fontSize, leading, useTheme, space, radius, weight } from '../../theme';
import { addedOnIfLate } from '../../domain/dates';
import { dayLabel } from '../format';
import { isEdited } from '../../domain/history';
import { isSettlement } from '../../domain/settle';
import { allocate, paidAmounts, payerIds, type Expense } from '../../domain/allocate';
import { listNames } from './entryForm';
import { compileFilters, filtersActive, involvedIds, NO_FILTERS, type DatePeriod, type RowFlag } from '../../domain/expenseFilter';
import { categoryLabel } from './ExpenseForm';
import type { Category } from '../../domain/categories';
import { whoName } from '../history/historyModel';
import { FadeIn } from '../../components/FadeIn';
import { Icon } from '../../components/Icon';
import { useFreshIds } from '../../theme/motion';

// After "paid · date": how the split differs from everyone sharing equally.
function splitHint(mode: string): string {
  switch (mode) {
    case 'EXPLICIT_EQUAL': return tr(' · some people');
    case 'EXACT': return tr(' · by amount');
    case 'PERCENT': return tr(' · by percentage');
    case 'WEIGHTED': return tr(' · by shares');
    default: return '';
  }
}

export function visibleExpenses(views: readonly ExpenseView[]): ExpenseView[] {
  return views.filter((v) => !v.deleted || v.status !== 'SYNCED').reverse();
}

const PERIODS: readonly [DatePeriod, string][] = [['', 'Any time'], ['last7', 'Last 7 days'], ['thisMonth', 'This month'], ['lastMonth', 'Last month']];
const FLAGS: readonly [RowFlag, string][] = [['', 'All'], ['receipt', 'With receipt'], ['unsynced', 'Not synced yet'], ['attention', 'Needs attention']];

// What every row needs besides its own expense; stable while the group's data is, so memoized rows skip.
// The specific reason a row needs attention, when it has one, instead of a generic red "Needs attention": a payment sent for
// confirmation is only waiting ("Waiting for Asha"), not failed. Null keeps the generic badge.
export function attentionDetail(v: Pick<ExpenseView, 'status' | 'attentionCode' | 'expense'>, participants: readonly ParticipantDoc[],
  name: (id?: string) => string): { text: string; tone: 'waiting' | 'bad' } | null {
  if (v.status !== 'NEEDS_ATTENTION' || !v.attentionCode) return null;
  const receiverId = isSettlement(v.expense) ? v.expense.explicitParticipantIds?.[0] : undefined;
  const joined = !!participants.find((p) => p.participantId === receiverId)?.claimedByUid;
  switch (v.attentionCode) {
    case 'APPROVAL_SENT':
      if (!receiverId) return { text: tr("Waiting for approval"), tone: 'waiting' };
      return { text: joined ? tr("Waiting for {0}", [name(receiverId)]) : tr("Waiting for a group owner"), tone: 'waiting' };
    case 'UNLINKED_CONSENT_REQUIRED':
      return receiverId ? { text: tr("{0} hasn't joined", [name(receiverId)]), tone: 'bad' } : null;
    case 'RECEIVER_LEFT':
      return receiverId ? { text: tr("{0} left the group", [name(receiverId)]), tone: 'bad' } : null;
    default:
      return null;
  }
}

// ux M2: what an expense means for this account, net of what it paid and its share. Null for payments, deleted rows,
// when nobody here is me, and when the split can't be worked out (the balances flag that elsewhere).
export type MyPart = { kind: 'owe' | 'lent'; minor: number } | { kind: 'none' } | null;
export function myPart(e: ExpenseView['expense'], participants: readonly ParticipantDoc[], accountingStartDate: string, me: string | null, deleted = false): MyPart {
  if (!me || deleted || isSettlement(e)) return null;
  try {
    const share = allocate(e as Expense, participants, accountingStartDate).get(me) ?? 0;
    const paid = paidAmounts(e as Expense, participants).get(me) ?? 0;
    if (!share && !paid) return { kind: 'none' };
    const net = paid - share;
    return net > 0 ? { kind: 'lent', minor: net } : net < 0 ? { kind: 'owe', minor: -net } : null;
  } catch {
    return null;
  }
}

interface RowContext {
  participants: readonly ParticipantDoc[];
  name: (id?: string) => string;
  currencyCode: string;
  accountingStartDate: string;
  timeZone: string;
  today: string;
  me: string | null;
  // This account's person in the group, for "You owe / You lent / Not involved".
  myParticipantId: string | null;
  hideAmounts: boolean;
  onOpen: (v: ExpenseView) => void;
}

const Gap = () => <View style={{ height: 8 }} />;
const keyOf = (v: ExpenseView) => v.expense.expenseId;

export interface ExpenseFeedProps {
  // Null while the group's people are still arriving: the header and footer show, with no expense section.
  views: readonly ExpenseView[] | null;
  participants: readonly ParticipantDoc[];
  currencyCode: string;
  accountingStartDate: string;
  timeZone: string;
  today: string;
  me: string | null;
  categories?: readonly Category[];
  onOpen: (v: ExpenseView) => void;
  // Editors only: the empty state's one next action.
  onAdd?: () => void;
  // A group with nobody else yet: the empty state also offers Invite people (ux M5).
  onInvite?: () => void;
  // Home's "Hide amounts": row amounts show as bullets and are read as "Amounts hidden".
  hideAmounts?: boolean;
  // Everything above the search field, and below the last row.
  header: ReactNode;
  footer?: ReactNode;
  // Scroller props (padding, testID, keyboard taps). The feed owns data, rows, header and footer.
  listProps?: Omit<FlatListProps<ExpenseView>, 'data' | 'renderItem' | 'keyExtractor' | 'ListHeaderComponent' | 'ListFooterComponent' | 'ItemSeparatorComponent'>;
}

export function ExpenseFeed({
  views,
  participants,
  currencyCode,
  accountingStartDate,
  timeZone,
  today,
  me,
  categories,
  onOpen,
  onAdd,
  onInvite,
  hideAmounts = false,
  header,
  footer,
  listProps,
}: ExpenseFeedProps) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [open, setOpen] = useState(false);
  const all = useMemo(() => (views ? visibleExpenses(views) : []), [views]);
  const names = useMemo(() => new Map(participants.map((p) => [p.participantId, p.displayName])), [participants]);
  const name = useCallback((id?: string) => (id && names.get(id)) || '?', [names]);
  const label = (e: ExpenseView['expense']) => (isSettlement(e) ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : '');
  // The screen passes a fresh closure each render; read it through a ref so the row context stays stable.
  const openRef = useRef(onOpen);
  useLayoutEffect(() => { openRef.current = onOpen; });
  const openRow = useCallback((v: ExpenseView) => openRef.current(v), []);
  const myParticipantId = useMemo(() => (me && participants.find((p) => p.claimedByUid === me)?.participantId) || null, [me, participants]);
  const ctx = useMemo<RowContext>(
    () => ({ participants, name, currencyCode, accountingStartDate, timeZone, today, me, myParticipantId, hideAmounts, onOpen: openRow }),
    [participants, name, currencyCode, accountingStartDate, timeZone, today, me, myParticipantId, hideAmounts, openRow],
  );
  const rows = useMemo(
    () => {
      const test = compileFilters(filters);
      return all.filter((v) =>
        test(v.expense, {
          label: label(v.expense),
          today,
          groupCurrencyCode: currencyCode,
          involved: filters.involvesId ? involvedIds(v.expense as never, participants, accountingStartDate) : undefined,
          hasReceipt: !!v.receipt,
          unsynced: v.status !== 'SYNCED',
          needsAttention: v.status === 'NEEDS_ATTENTION' || v.receipt?.status === 'FAILED',
        }),
      );
    },
    [all, filters, today, currencyCode, participants, accountingStartDate], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const fresh = useFreshIds(all.map((v) => v.expense.expenseId)); // a row added after the list was showing fades in
  const usedCategories = useMemo(() => [...new Set(all.map((v) => v.expense.categoryId))], [all]);
  const usedCurrencies = useMemo(() => [...new Set(all.map((v) => v.expense.originalCurrencyCode).filter(Boolean))].sort(), [all]);
  const usedPayers = useMemo(() => [...new Set(all.flatMap((v) => payerIds(v.expense)))], [all]);
  const renderRow = useCallback<ListRenderItem<ExpenseView>>(
    ({ item }) => <ExpenseRow v={item} animate={fresh.has(item.expense.expenseId)} ctx={ctx} />,
    [fresh, ctx],
  );
  const active = filtersActive(filters);
  const controls = !views ? null : !all.length ? (
    <View style={{ gap: space.sm, marginTop: space.md }}>
      <Body muted>{onAdd ? tr("No expenses yet. Add the first one, or share a payment confirmation to MoniSplit.") : tr("No expenses yet.")}</Body>
      {onAdd ? <Button title={tr("Add the first expense")} icon="plus" tone="secondary" onPress={onAdd} testID="empty-add-expense" /> : null}
      {onInvite ? <Button title={tr("Invite people")} icon="userPlus" tone="secondary" onPress={onInvite} testID="empty-invite" /> : null}
    </View>
  ) : (
    <View style={{ gap: space.sm, marginTop: space.md, marginBottom: rows.length ? 8 : 0 }}>
      <Field
        label={tr("Search by name or amount")} testID="expense-search" value={filters.text} returnKeyType="search"
        onChangeText={(text) => setFilters((f) => ({ ...f, text }))}
      />
      <Button
        title={open ? tr("Hide filters") : active ? tr("Filters (on)") : tr("Filters")} tone="secondary" size="sm"
        onPress={() => setOpen((o) => !o)} testID="expense-filters-toggle"
      />
      {open ? (
        <View style={{ gap: space.sm }}>
          <Heading level={3}>{tr("Category")}</Heading>
          <ChipRow>
            <Chip label={tr("All categories")} selected={!filters.categoryId} onPress={() => setFilters((f) => ({ ...f, categoryId: '' }))} />
            {usedCategories.map((id) => (
              <Chip key={id} testID={`expense-filter-category-${id}`} label={isSettlement({ categoryId: id }) ? tr("Payment") : categoryLabel(id, categories)} selected={filters.categoryId === id}
                onPress={() => setFilters((f) => ({ ...f, categoryId: f.categoryId === id ? '' : id }))} />
            ))}
          </ChipRow>
          <Heading level={3}>{tr("Paid by")}</Heading>
          <ChipRow>
            <Chip label={tr("Anyone")} selected={!filters.payerId} onPress={() => setFilters((f) => ({ ...f, payerId: '' }))} />
            {usedPayers.map((id) => (
              <Chip key={id} testID={`expense-filter-payer-${id}`} label={name(id)} selected={filters.payerId === id}
                onPress={() => setFilters((f) => ({ ...f, payerId: f.payerId === id ? '' : id }))} />
            ))}
          </ChipRow>
          <Heading level={3}>{tr("With")}</Heading>
          <ChipRow>
            <Chip label={tr("Anyone")} selected={!filters.involvesId} onPress={() => setFilters((f) => ({ ...f, involvesId: '' }))} />
            {participants.map((p) => (
              <Chip key={p.participantId} testID={`expense-filter-with-${p.participantId}`} label={p.displayName} selected={filters.involvesId === p.participantId}
                onPress={() => setFilters((f) => ({ ...f, involvesId: f.involvesId === p.participantId ? '' : p.participantId }))} />
            ))}
          </ChipRow>
          <Heading level={3}>{tr("When")}</Heading>
          <ChipRow>
            {PERIODS.map(([id, text]) => (
              <Chip key={id || 'any'} testID={`expense-filter-period-${id || 'any'}`} label={tr(text)} selected={filters.period === id}
                onPress={() => setFilters((f) => ({ ...f, period: f.period === id ? '' : id }))} />
            ))}
          </ChipRow>
          <Field label={tr("From date (YYYY-MM-DD)")} testID="expense-filter-date-from" value={filters.dateFrom} autoCapitalize="none"
            onChangeText={(v) => setFilters((f) => ({ ...f, dateFrom: v.trim() }))} />
          <Field label={tr("To date (YYYY-MM-DD)")} testID="expense-filter-date-to" value={filters.dateTo} autoCapitalize="none"
            onChangeText={(v) => setFilters((f) => ({ ...f, dateTo: v.trim() }))} />
          <Field label={tr("Minimum amount")} testID="expense-filter-min" value={filters.minAmount} keyboardType="decimal-pad"
            onChangeText={(minAmount) => setFilters((f) => ({ ...f, minAmount }))} />
          <Field label={tr("Maximum amount")} testID="expense-filter-max" value={filters.maxAmount} keyboardType="decimal-pad"
            onChangeText={(maxAmount) => setFilters((f) => ({ ...f, maxAmount }))} />
          {usedCurrencies.length > 1 ? (
            <>
              <Heading level={3}>{tr("Currency")}</Heading>
              <ChipRow>
                {usedCurrencies.map((c) => (
                  <Chip key={c} testID={`expense-filter-currency-${c}`} label={c} selected={filters.currency === c}
                    onPress={() => setFilters((f) => ({ ...f, currency: f.currency === c ? '' : c }))} />
                ))}
              </ChipRow>
            </>
          ) : null}
          <Heading level={3}>{tr("Show")}</Heading>
          <ChipRow>
            {FLAGS.map(([id, text]) => (
              <Chip key={id || 'all'} testID={`expense-filter-flag-${id || 'all'}`} label={tr(text)} selected={filters.flag === id}
                onPress={() => setFilters((f) => ({ ...f, flag: f.flag === id ? '' : id }))} />
            ))}
          </ChipRow>
        </View>
      ) : null}
      {active ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
          <Body muted small>{tr("{0} of {1} expenses", [rows.length, all.length])}</Body>
          <Button title={tr("Clear filters")} tone="quiet" size="sm" onPress={() => setFilters(NO_FILTERS)} testID="expense-filters-clear" />
        </View>
      ) : null}
      {active && !rows.length ? <Body muted>{tr("No expenses match these filters.")}</Body> : null}
    </View>
  );
  return (
    <KeyboardAwareList
      initialNumToRender={12}
      {...listProps}
      data={views ? rows : []}
      keyExtractor={keyOf}
      renderItem={renderRow}
      ItemSeparatorComponent={Gap}
      // Elements, not component types: a component type defined here would remount the search field on every
      // keystroke and drop its focus.
      ListHeaderComponent={<View><View style={{ gap: space.lg }}>{header}</View>{controls}</View>}
      ListFooterComponent={footer ? <View style={{ marginTop: space.md }}>{footer}</View> : undefined}
    />
  );
}

const ExpenseRow = memo(function ExpenseRow({ v, animate, ctx }: { v: ExpenseView; animate: boolean; ctx: RowContext }) {
  const t = useTheme();
  const { name, participants, currencyCode, accountingStartDate, timeZone, today, me, myParticipantId, hideAmounts, onOpen } = ctx;
  // "Asha" or "Asha and Balu" when several paid.
  const paidBy = (e: ExpenseView['expense']) => listNames(payerIds(e).map((id) => name(id)));
  const e = v.expense;
  const repaid = isSettlement(e);
  const title = repaid ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : e.description;
  const addedOn = addedOnIfLate(v.authorship?.createdAt, e.expenseDate, accountingStartDate, timeZone);
  const late = addedOn ? ` · ${tr('added {0}', [dayLabel(addedOn, today)])}` : '';
  const editedBy = v.authorship && isEdited(v.authorship) ? whoName(v.authorship.updatedByUid, { me, people: participants }) : null;
  // ui.md #3: "Edited by" rides on the meta line instead of taking a line of its own.
  const editedSpan = editedBy ? <Text testID={`expense-edited-${e.expenseId}`}>{` · ${tr('Edited by {0}', [editedBy])}`}</Text> : null;
  const detail = attentionDetail(v, participants, name);
  const total = formatMoney(e.convertedGroupAmountMinor, currencyCode);
  const part = useMemo(() => myPart(e, participants, accountingStartDate, myParticipantId, v.deleted), [e, participants, accountingStartDate, myParticipantId, v.deleted]);
  const partText = (m: (x: number) => string) => !part ? '' : part.kind === 'none' ? tr("Not involved")
    : part.kind === 'owe' ? tr("You owe {0}", [m(part.minor)]) : tr("You lent {0}", [m(part.minor)]);
  const shown = (x: number) => (hideAmounts ? HIDDEN_AMOUNT : formatMoney(x, currencyCode));
  const said = (x: number) => (hideAmounts ? tr("Amounts hidden") : formatMoney(x, currencyCode));
  return (
          <FadeIn animate={animate}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr(repaid ? "{0}, {1}, payment, {3}{4}" : "{0}, {1}, paid by {2}, {3}{4}", [title, said(e.convertedGroupAmountMinor), paidBy(e), dayLabel(e.expenseDate, today), v.deleted ? tr(', deleted') : ''])
              + (part ? `, ${partText(said)}` : '')
              + (v.receipt && !repaid ? `, ${tr('has a bill photo')}` : '')
              + (editedBy ? `, ${tr('Edited by {0}', [editedBy])}` : '')}
            onPress={() => onOpen(v)}
            testID={`expense-${e.expenseId}`}
            style={({ pressed }) => ({
              minHeight: TOUCH,
              padding: space.md,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: v.status === 'NEEDS_ATTENTION' && detail?.tone !== 'waiting' ? t.bad : t.line,
              backgroundColor: t.surface,
              gap: space.xs,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            {/* ui.md #3: the amount never drops under a long title; amounts line up on the right. */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
              <Text
                numberOfLines={2}
                style={{ flex: 1, color: t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.bold, textDecorationLine: v.deleted ? 'line-through' : 'none' }}
              >
                {title}
              </Text>
              <View style={{ flexShrink: 0, alignItems: 'flex-end', maxWidth: '50%' }}>
                <Amount hidden={hideAmounts} style={{ fontWeight: weight.bold, textAlign: 'right' }} testID={`expense-amount-${e.expenseId}`}>{total}</Amount>
                {part ? (
                  <Text testID={`expense-mine-${e.expenseId}`} numberOfLines={1}
                    style={{ color: part.kind === 'owe' ? t.bad : part.kind === 'lent' ? t.good : t.ink2, fontSize: fontSize.small, lineHeight: leading.small, textAlign: 'right' }}>
                    {partText(shown)}
                  </Text>
                ) : null}
              </View>
            </View>
            {repaid ? (
              <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>
                {tr("Payment · {0}", [dayLabel(e.expenseDate, today)]) + late}
                {editedSpan}
              </Text>
            ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs }}>
              <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, flexShrink: 1 }}>
                {tr("{0} paid · {1}{2}", [paidBy(e), dayLabel(e.expenseDate, today), splitHint(e.splitMode)]) + late}
                {editedSpan}
              </Text>
              {/* Decorative here: the row's own label already says "has a bill photo". */}
              {v.receipt ? <View testID={`expense-photo-${e.expenseId}`} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden><Icon name="camera" size={14} color={t.ink2} /></View> : null}
            </View>
            )}
            {e.rateSource === 'MANUAL' ? (
              <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{conversionText(e, currencyCode)}</Text>
            ) : null}
            {v.status !== 'SYNCED' ? <StatusBadge status={v.status} detail={detail} testID={`expense-status-${e.expenseId}`} /> : null}
          </Pressable>
          </FadeIn>
  );
});
