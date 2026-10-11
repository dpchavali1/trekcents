import { tr } from '../../i18n/index';
// "All expenses", latest first (spec 2.4). Each row shows its own sync
// state; deletions still waiting to upload stay visible as such.
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { StatusBadge } from '../../components/StatusBadge';
import { Body, Button, Chip, ChipRow, Field, Heading } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import { conversionText, formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { TOUCH, type as fontSize, useTheme } from '../../theme';
import { dayLabel } from '../format';
import { isEdited } from '../../domain/history';
import { isSettlement } from '../../domain/settle';
import { filtersActive, matchesFilters, NO_FILTERS } from '../../domain/expenseFilter';
import { categoryLabel } from './ExpenseForm';
import type { Category } from '../../domain/categories';
import { whoName } from '../history/historyModel';

export function visibleExpenses(views: readonly ExpenseView[]): ExpenseView[] {
  return views.filter((v) => !v.deleted || v.status !== 'SYNCED').reverse();
}

export function ExpenseList({
  views,
  participants,
  currencyCode,
  today,
  me,
  categories,
  onOpen,
}: {
  views: readonly ExpenseView[];
  participants: readonly ParticipantDoc[];
  currencyCode: string;
  today: string;
  me: string | null;
  categories?: readonly Category[];
  onOpen: (v: ExpenseView) => void;
}) {
  const t = useTheme();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [open, setOpen] = useState(false);
  const all = visibleExpenses(views);
  const name = (id?: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  const label = (e: ExpenseView['expense']) => (isSettlement(e) ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : '');
  const rows = useMemo(() => all.filter((v) => matchesFilters(v.expense, filters, label(v.expense))), [all, filters]); // eslint-disable-line react-hooks/exhaustive-deps
  const usedCategories = useMemo(() => [...new Set(all.map((v) => v.expense.categoryId))], [all]);
  const usedPayers = useMemo(() => [...new Set(all.map((v) => v.expense.payerParticipantId))], [all]);
  if (!all.length) return <Body muted>{tr("No expenses yet. Use Add expense to record the first one.")}</Body>;
  const active = filtersActive(filters);
  return (
    <View style={{ gap: 8 }}>
      <Field
        label={tr("Search expenses")} testID="expense-search" value={filters.text} returnKeyType="search"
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
        </View>
      ) : null}
      {active ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Body muted small>{tr("{0} of {1} expenses", [rows.length, all.length])}</Body>
          <Button title={tr("Clear filters")} tone="quiet" size="sm" onPress={() => setFilters(NO_FILTERS)} testID="expense-filters-clear" />
        </View>
      ) : null}
      {active && !rows.length ? <Body muted>{tr("No expenses match these filters.")}</Body> : null}
      {rows.map((v) => {
        const e = v.expense;
        const repaid = isSettlement(e);
        const title = repaid ? tr("{0} paid {1}", [name(e.payerParticipantId), name(e.explicitParticipantIds?.[0])]) : e.description;
        const editedBy = v.authorship && isEdited(v.authorship) ? whoName(v.authorship.updatedByUid, { me, people: participants }) : null;
        return (
          <Pressable
            key={e.expenseId}
            accessibilityRole="button"
            accessibilityLabel={tr(repaid ? "{0}, {1}, payment, {3}{4}" : "{0}, {1}, paid by {2}, {3}{4}", [title, formatMoney(e.convertedGroupAmountMinor, currencyCode), name(e.payerParticipantId), dayLabel(e.expenseDate, today), v.deleted ? tr(', deleted') : ''])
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
              <Text style={{ color: t.ink2, fontSize: fontSize.small }}>{tr("Payment · {0}", [dayLabel(e.expenseDate, today)])}</Text>
            ) : (
            <Text style={{ color: t.ink2, fontSize: fontSize.small }}>
              {tr("{0} paid · {1}{2}{3}", [name(e.payerParticipantId), dayLabel(e.expenseDate, today), e.splitMode === 'EXPLICIT_EQUAL' ? tr(' · some people') : '', v.receipt ? ' · 📷' : ''])}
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
        );
      })}
    </View>
  );
}
