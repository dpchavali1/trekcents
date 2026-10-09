import { tr } from '../../i18n/index';
// Home group card (spec 2.3): name, people, the group's own currency and
// total, latest activity and sync state. Options are a visible button, not
// a long-press.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { groupStatus, StatusBadge } from '../../components/StatusBadge';
import type { HomeGroupCard } from '../../data/groups';
import { formatMoney } from '../../i18n/money';
import { TOUCH, type as fontSize, useTheme } from '../../theme';
import { dayLabel, plural } from '../format';

export function GroupCard({
  card,
  today,
  onOpen,
  onOptions,
}: {
  card: HomeGroupCard;
  today: string;
  onOpen: () => void;
  onOptions: () => void;
}) {
  const t = useTheme();
  const s = groupStatus(card.pendingCount, card.attentionCount);
  const latest = card.latest ? tr("Latest: {0} · {1}", [card.latest.description, dayLabel(card.latest.expenseDate, today)]) : tr("No expenses yet");
  return (
    <View style={{ backgroundColor: t.surface, borderColor: t.line, borderWidth: 1, borderRadius: 16, flexDirection: 'row' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("{0}, {1}, total {2}", [card.name, plural(card.peopleCount, 'person', 'people'), formatMoney(card.totalMinor, card.currencyCode)])}
        accessibilityHint={card.revoked ? tr("Your access was removed") : tr("Opens the group")}
        onPress={onOpen}
        testID={`group-card-${card.groupId}`}
        style={({ pressed }) => ({ flex: 1, padding: 16, gap: 6, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 }}>
          <Text style={{ color: t.ink, fontSize: fontSize.subheading, fontWeight: '800', flexShrink: 1 }}>{card.name}</Text>
          <Text style={{ color: t.ink2, fontSize: fontSize.small, fontWeight: '700' }}>{card.currencyCode}</Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ color: t.ink2, fontSize: fontSize.body }}>{plural(card.peopleCount, 'person', 'people')}</Text>
          <Text style={{ color: t.ink, fontSize: fontSize.body, fontWeight: '700' }}>{tr("Total")}{' '}{formatMoney(card.totalMinor, card.currencyCode)}
          </Text>
        </View>
        <Text style={{ color: t.ink2, fontSize: fontSize.small }} numberOfLines={2}>
          {latest}
        </Text>
        {card.revoked ? (
          <Text style={{ color: t.bad, fontSize: fontSize.small, fontWeight: '700' }}>{tr("✕ Your access to this group was removed")}</Text>
        ) : (
          <StatusBadge status={s.status} count={s.count} />
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("Options for {0}", [card.name])}
        onPress={onOptions}
        testID={`group-options-${card.groupId}`}
        style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 14 }}
      >
        <Text style={{ color: t.ink2, fontSize: 22, fontWeight: '800' }}>⋯</Text>
      </Pressable>
    </View>
  );
}
