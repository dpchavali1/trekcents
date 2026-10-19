import { tr } from '../../i18n/index';
// Home group card (spec 2.3): name, people, the group's own currency and
// total (the card's hero), latest activity, and sync state only when
// something still needs uploading or attention. Options are a visible button, not
// a long-press.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { groupStatus, StatusBadge } from '../../components/StatusBadge';
import { IconButton } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { formatMoney } from '../../i18n/money';
import { type as fontSize, leading, space, tabularNums, surfaceStyle, useTheme, weight } from '../../theme';
import { dayLabel, plural } from '../format';
import { positionLines } from './homePosition';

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
  const pos = positionLines(card);
  const latest = card.latest ? tr("Latest: {0} · {1}", [card.latest.description, dayLabel(card.latest.expenseDate, today)]) : tr("No expenses yet");
  return (
    <View style={[surfaceStyle(t), { flexDirection: 'row' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr("{0}, {1}, total {2}", [card.name, plural(card.peopleCount, 'person', 'people'), formatMoney(card.totalMinor, card.currencyCode)]) + (pos ? `, ${pos.headline}${pos.status ? `, ${pos.status}` : ''}` : '')}
        accessibilityHint={card.revoked ? tr("Your access was removed") : tr("Opens the group")}
        onPress={onOpen}
        testID={`group-card-${card.groupId}`}
        style={({ pressed }) => ({ flex: 1, padding: space.lg, paddingRight: 0, gap: space.xs, opacity: pressed ? 0.85 : 1 })}
      >
        {card.pinned ? <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }} testID={`group-pinned-${card.groupId}`}>{tr("Pinned")}</Text> : null}
        <Text style={{ color: t.ink, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.bold }}>{card.name}</Text>
        <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>
          {`${plural(card.peopleCount, 'person', 'people')} · ${card.currencyCode}`}
        </Text>
        {pos ? (
          <View style={{ paddingTop: space.xs }} testID={`group-position-${card.groupId}`}>
            <Text style={[{ color: pos.tone === 'good' ? t.good : pos.tone === 'bad' ? t.bad : t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.bold }, tabularNums]}>{pos.headline}</Text>
            {pos.status ? <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>{pos.status}</Text> : null}
          </View>
        ) : null}
        <View style={{ paddingTop: space.sm, gap: 2 }}>
          <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.medium }}>{tr("Total")}</Text>
          <Text
            style={[{ color: t.ink, fontSize: fontSize.title, lineHeight: leading.title, fontWeight: weight.hero, letterSpacing: -0.5 }, tabularNums]}
            adjustsFontSizeToFit
            numberOfLines={1}
          >
            {formatMoney(card.totalMinor, card.currencyCode)}
          </Text>
        </View>
        <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }} numberOfLines={2}>
          {latest}
        </Text>
        {card.revoked ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: space.xs }}>
            <Icon name="removed" size={18} color={t.bad} />
            <Text style={{ flex: 1, color: t.bad, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{tr("Your access to this group was removed")}</Text>
          </View>
        ) : s.status !== 'SYNCED' ? (
          <View style={{ paddingTop: space.xs }}>
            <StatusBadge status={s.status} count={s.count} />
          </View>
        ) : null}
      </Pressable>
      <View style={{ paddingTop: space.sm, paddingRight: space.xs }}>
        <IconButton icon="more" accessibilityLabel={tr("Options for {0}", [card.name])} onPress={onOptions} testID={`group-options-${card.groupId}`} />
      </View>
    </View>
  );
}
