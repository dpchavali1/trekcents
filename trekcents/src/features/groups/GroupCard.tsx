import { tr } from '../../i18n/index';
// Home group card (spec 2.3, UX phase 2): initial, name, people, the group's own currency, your position (the card's
// hero; the total stays secondary even when you have none), the total, latest activity, and sync state only when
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

/** The group's first letter for its badge; Array.from keeps a surrogate pair (emoji) whole. */
export function initial(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase();
}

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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }} testID={`group-initial-${card.groupId}`}>
            <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: weight.bold }} allowFontScaling={false}>{initial(card.name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.ink, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.bold }}>{card.name}</Text>
            <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>
              {`${plural(card.peopleCount, 'person', 'people')} · ${card.currencyCode}`}
            </Text>
          </View>
        </View>
        {/* Your own position is the card's hero (the only title-size number on Home); the group total is always secondary,
            even when unlinked or removed and the total is all there is. */}
        {pos ? (
          <View style={{ paddingTop: space.sm, gap: 2 }} testID={`group-position-${card.groupId}`}>
            <Text style={[{ color: pos.tone === 'good' ? t.good : pos.tone === 'bad' ? t.bad : t.ink, fontSize: fontSize.title, lineHeight: leading.title, fontWeight: weight.hero, letterSpacing: -0.5 }, tabularNums]}>{pos.headline}</Text>
            {pos.status ? <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>{pos.status}</Text> : null}
            <Text style={[{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }, tabularNums]} testID={`group-total-${card.groupId}`}>
              {tr("Total {0}", [formatMoney(card.totalMinor, card.currencyCode)])}
            </Text>
          </View>
        ) : (
          <View style={{ paddingTop: space.sm, gap: 2 }}>
            <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.medium }}>{tr("Total")}</Text>
            <Text
              style={[{ color: t.ink2, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.semibold }, tabularNums]}
              adjustsFontSizeToFit
              numberOfLines={1}
              testID={`group-total-${card.groupId}`}
            >
              {formatMoney(card.totalMinor, card.currencyCode)}
            </Text>
          </View>
        )}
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
