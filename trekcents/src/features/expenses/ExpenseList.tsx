import { tr } from '../../i18n/index';
// "All expenses", latest first (spec 2.4). Each row shows its own sync
// state; deletions still waiting to upload stay visible as such.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StatusBadge } from '../../components/StatusBadge';
import { Body } from '../../components/ui';
import type { ExpenseView } from '../../data/repo';
import { conversionText, formatMoney } from '../../i18n/money';
import type { ParticipantDoc } from '../../domain/schema';
import { TOUCH, type as fontSize, useTheme } from '../../theme';
import { dayLabel } from '../format';
import { isEdited } from '../../domain/history';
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
  onOpen,
}: {
  views: readonly ExpenseView[];
  participants: readonly ParticipantDoc[];
  currencyCode: string;
  today: string;
  me: string | null;
  onOpen: (v: ExpenseView) => void;
}) {
  const t = useTheme();
  const rows = visibleExpenses(views);
  if (!rows.length) return <Body muted>{tr("No expenses yet. Add the first one above.")}</Body>;
  const name = (id: string) => participants.find((p) => p.participantId === id)?.displayName ?? '?';
  return (
    <View style={{ gap: 8 }}>
      {rows.map((v) => {
        const e = v.expense;
        const editedBy = v.authorship && isEdited(v.authorship) ? whoName(v.authorship.updatedByUid, { me, people: participants }) : null;
        return (
          <Pressable
            key={e.expenseId}
            accessibilityRole="button"
            accessibilityLabel={tr("{0}, {1}, paid by {2}, {3}{4}", [e.description, formatMoney(e.convertedGroupAmountMinor, currencyCode), name(e.payerParticipantId), dayLabel(e.expenseDate, today), v.deleted ? tr(', deleted') : ''])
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
                {e.description}
              </Text>
              <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700' }}>{formatMoney(e.convertedGroupAmountMinor, currencyCode)}</Text>
            </View>
            <Text style={{ color: t.ink2, fontSize: fontSize.small }}>
              {tr("{0} paid · {1}{2}{3}", [name(e.payerParticipantId), dayLabel(e.expenseDate, today), e.splitMode === 'EXPLICIT_EQUAL' ? tr(' · some people') : '', v.receipt ? ' · 📷' : ''])}
            </Text>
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
