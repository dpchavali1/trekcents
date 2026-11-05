import { tr } from '../../i18n/index';
// "All expenses", latest first (spec 2.4). Each row shows its own sync
// state; deletions still waiting to upload stay visible as such.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Chip, ChipRow, Field, Heading } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import { conversionText, formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { TOUCH, type as fontSize, useTheme } from '../../theme';
import { addedOnIfLate } from '../../domain/dates';
import { dayLabel } from '../format';
import { isEdited } from '../../domain/history';
import { isSettlement } from '../../domain/settle';
import { payerIds } from '../../domain/allocate';
import { listNames } from './entryForm';
import { compileFilters, filtersActive, involvedIds, NO_FILTERS, type DatePeriod, type RowFlag } from '../../domain/expenseFilter';
import { categoryLabel } from './ExpenseForm';
import type { Category } from '../../domain/categories';
import { whoName } from '../history/historyModel';
import { FadeIn } from '../../components/FadeIn';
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
// Rows mounted per page; latest first, so the expenses people open most are always in the first page.
export const PAGE = 50;

export function ExpenseList({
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
}: {
  views: readonly ExpenseView[];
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
}) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [open, setOpen] = useState(false);
  // How many matching rows are mounted. The list sits inside the group screen's one ScrollView (between dashboard
  // sections), so a nested FlatList couldn't virtualize; instead it mounts a page and grows on request. Any filter
  // change starts again from one page (filters is a new object on every change).
  const [shown, setShown] = useState({ filters, limit: PAGE });
  const limit = shown.filters === filters ? shown.limit : PAGE;
  // Stable across parent re-renders so memoized rows stay memoized; GroupScreen passes a fresh arrow each render.
  const onOpenRef = useRef(onOpen);
  useEffect(() => { onOpenRef.current = onOpen; });
  const openRow = useCallback((v: ExpenseView) => onOpenRef.current(v), []);
  const all = useMemo(() => visibleExpenses(views), [views]);
  const name = (id?: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  const label = (e: ExpenseView['expense']) => (isSettlement(e) ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : '');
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
  if (!all.length) {
    return (
      <View style={{ gap: 8 }}>
        <Body muted>{onAdd ? tr("No expenses yet. Add the first one, or share a payment confirmation to MoniSplit.") : tr("No expenses yet.")}</Body>
        {onAdd ? <Button title={tr("Add the first expense")} icon="plus" tone="secondary" onPress={onAdd} testID="empty-add-expense" /> : null}
      </View>
    );
  }
  const active = filtersActive(filters);
  return (
    <View style={{ gap: 8 }}>
      <Field
        label={tr("Search by name or amount")} testID="expense-search" value={filters.text} returnKeyType="search"
        onChangeText={(text) => setFilters((f) => ({ ...f, text }))}
      />
      <Button
        title={open ? tr("Hide filters") : active ? tr("Filters (on)") : tr("Filters")} tone="secondary" size="sm"
        onPress={() => setOpen((o) => !o)} testID="expense-filters-toggle"
      />
      {open ? (
        <View style={{ gap: 8 }}>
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
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Body muted small>{tr("{0} of {1} expenses", [rows.length, all.length])}</Body>
          <Button title={tr("Clear filters")} tone="quiet" size="sm" onPress={() => setFilters(NO_FILTERS)} testID="expense-filters-clear" />
        </View>
      ) : null}
      {active && !rows.length ? <Body muted>{tr("No expenses match these filters.")}</Body> : null}
      {rows.slice(0, limit).map((v) => (
        <ExpenseRow
          key={v.expense.expenseId} v={v} participants={participants} currencyCode={currencyCode} accountingStartDate={accountingStartDate}
          timeZone={timeZone} today={today} me={me} animate={fresh.has(v.expense.expenseId)} onOpen={openRow}
        />
      ))}
      {rows.length > limit ? (
        <Button
          title={tr("Show more ({0} older)", [rows.length - limit])} tone="secondary" size="sm"
          onPress={() => setShown({ filters, limit: limit + PAGE })} testID="expense-list-more"
        />
      ) : null}
    </View>
  );
}

// Memoized so a parent re-render (a notice, a sheet opening) doesn't re-format every row; a row re-renders only when
// its own view or the shared context it reads changes.
const ExpenseRow = React.memo(function ExpenseRow({
  v, participants, currencyCode, accountingStartDate, timeZone, today, me, animate, onOpen,
}: {
  v: ExpenseView;
  participants: readonly ParticipantDoc[];
  currencyCode: string;
  accountingStartDate: string;
  timeZone: string;
  today: string;
  me: string | null;
  animate: boolean;
  onOpen: (v: ExpenseView) => void;
}) {
  const t = useTheme();
  const name = (id?: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  const e = v.expense;
  const paidBy = listNames(payerIds(e).map((id) => name(id)));
  const repaid = isSettlement(e);
  const title = repaid ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : e.description;
  const addedOn = addedOnIfLate(v.authorship?.createdAt, e.expenseDate, accountingStartDate, timeZone);
  const late = addedOn ? ` · ${tr('added {0}', [dayLabel(addedOn, today)])}` : '';
  const editedBy = v.authorship && isEdited(v.authorship) ? whoName(v.authorship.updatedByUid, { me, people: participants }) : null;
  return (
    <FadeIn animate={animate}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tr(repaid ? "{0}, {1}, payment, {3}{4}" : "{0}, {1}, paid by {2}, {3}{4}", [title, formatMoney(e.convertedGroupAmountMinor, currencyCode), paidBy, dayLabel(e.expenseDate, today), v.deleted ? tr(', deleted') : ''])
        + (editedBy ? `, ${tr('Edited by {0}', [editedBy])}` : '')}
      onPress={() => onOpen(v)}
      testID={`expense-${e.expenseId}`}
      style={({ pressed }) => ({
        minHeight: TOUCH,
        padding: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: v.status === 'NEEDS_ATTENTION' ? t.bad : t.line,
        backgroundColor: t.surface,
        gap: 6,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        <Text
          style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700', flexShrink: 1, textDecorationLine: v.deleted ? 'line-through' : 'none' }}
        >
          {title}
        </Text>
        <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700' }}>{formatMoney(e.convertedGroupAmountMinor, currencyCode)}</Text>
      </View>
      {repaid ? (
        <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{tr("Payment · {0}", [dayLabel(e.expenseDate, today)]) + late}</Text>
      ) : (
      <Text style={{ color: t.ink2, fontSize: fontSize.small }}>
        {tr("{0} paid · {1}{2}{3}", [paidBy, dayLabel(e.expenseDate, today), splitHint(e.splitMode), v.receipt ? ' · 📷' : '']) + late}
      </Text>
      )}
      {e.rateSource === 'MANUAL' ? (
        <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{conversionText(e, currencyCode)}</Text>
      ) : null}
      {editedBy ? (
        <Text style={{ color: t.ink2, fontSize: fontSize.small, fontStyle: 'italic' }} testID={`expense-edited-${e.expenseId}`}>
          {tr('Edited by {0}', [editedBy])}
        </Text>
      ) : null}
      {v.status !== 'SYNCED' ? <StatusBadge status={v.status} /> : null}
    </Pressable>
    </FadeIn>
  );
});
