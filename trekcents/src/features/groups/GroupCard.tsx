import { tr } from '../../i18n/index';
// Home group card (spec 2.3, home redesign 2026-11-12): identity row (initial, name, pin, options), people and the
// group's own currency, then your position as the hero: the words ("You get back") on a small line above the amount so
// the amount stays on one line, then what to do about it. One quiet meta line under a divider carries the total and
// the latest expense. A settled group stays short. Sync state shows only when something needs uploading or attention.
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { groupStatus, StatusBadge } from '../../components/StatusBadge';
import { HIDDEN_AMOUNT, IconButton } from '../../components/ui';
import type { HomeGroupCard } from '../../data/groups';
import { formatMoney } from '../../i18n/money';
import { type as fontSize, leading, radius, space, tabularNums, surfaceStyle, useTheme, weight } from '../../theme';
import { dayLabel, plural } from '../format';
import { positionLines } from './homePosition';

/** The group's first letter for its badge; Array.from keeps a surrogate pair (emoji) whole. */
export function initial(name: string): string {
  return (Array.from(name.trim())[0] ?? '?').toLocaleUpperCase();
}

/** Shown instead of an amount while "Hide amounts" is on (defined with Amount in components/ui). */
export { HIDDEN_AMOUNT };

export function GroupCard({
  card,
  today,
  onOpen,
  onOptions,
  hideAmounts = false,
}: {
  card: HomeGroupCard;
  today: string;
  onOpen: () => void;
  onOptions: () => void;
  hideAmounts?: boolean;
}) {
  const t = useTheme();
  const s = groupStatus(card.pendingCount, card.attentionCount);
  const pos = positionLines(card);
  const money = (minor: number) => (hideAmounts ? HIDDEN_AMOUNT : formatMoney(minor, card.currencyCode));
  const total = money(card.totalMinor);
  const latest = card.latest ? `${card.latest.description} · ${dayLabel(card.latest.expenseDate, today)}` : tr("No expenses yet");
  const settled = pos?.tone === 'neutral';
  const small = { color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small };
  // Screen readers get the whole sentence; with amounts hidden they hear "hidden" rather than the number.
  const said = hideAmounts ? tr("Amounts hidden") : null;
  const a11y = tr("{0}, {1}, total {2}", [card.name, plural(card.peopleCount, 'person', 'people'), said ?? total])
    + (pos ? `, ${said && pos.amount ? `${pos.label}, ${said}` : pos.headline}${pos.status ? `, ${pos.status}` : ''}` : '')
    + (card.pinned ? `, ${tr("Pinned")}` : '');
  return (
    <View style={[surfaceStyle(t), { flexDirection: 'row', overflow: 'hidden' }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11y}
        accessibilityHint={card.revoked ? tr("Your access was removed") : tr("Opens the group")}
        onPress={onOpen}
        testID={`group-card-${card.groupId}`}
        // A surface tint when pressed, not a fade: fading dims the text below its contrast.
        style={({ pressed }) => ({ flex: 1, padding: space.lg, paddingRight: 0, gap: space.sm, backgroundColor: pressed ? t.surface2 : 'transparent' })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ width: 40, height: 40, borderRadius: radius.md, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }} testID={`group-initial-${card.groupId}`} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            <Text style={{ color: t.accent, fontSize: fontSize.body, fontWeight: weight.bold }} allowFontScaling={false}>{initial(card.name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
              <Text style={{ flexShrink: 1, color: t.ink, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.bold }} numberOfLines={1}>{card.name}</Text>
              {card.pinned ? <View testID={`group-pinned-${card.groupId}`}><Icon name="pin" size={16} color={t.ink2} /></View> : null}
            </View>
            <Text style={small} numberOfLines={1}>{`${plural(card.peopleCount, 'person', 'people')} · ${card.currencyCode}`}</Text>
          </View>
        </View>

        {pos && settled ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }} testID={`group-position-${card.groupId}`}>
            <Icon name="check" size={20} color={t.good} />
            <Text style={{ color: t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>{pos.label}</Text>
          </View>
        ) : pos ? (
          // Your own position is the card's hero (the only title-size number on a card); words carry the meaning with
          // the colour and the arrow, so it never relies on colour alone.
          <View style={{ gap: 2 }} testID={`group-position-${card.groupId}`}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
              <Icon name={pos.tone === 'good' ? 'arrowIn' : 'arrowOut'} size={18} color={pos.tone === 'good' ? t.good : t.bad} strokeWidth={2.4} />
              <Text style={{ color: pos.tone === 'good' ? t.good : t.bad, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{`${pos.label} `}</Text>
            </View>
            <Text
              style={[{ color: t.ink, fontSize: fontSize.title, lineHeight: leading.title, fontWeight: weight.hero, letterSpacing: -0.5 }, tabularNums]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
              testID={`group-amount-${card.groupId}`}
              accessibilityLabel={said ?? undefined}
            >
              {hideAmounts ? HIDDEN_AMOUNT : pos.amount}
            </Text>
            {pos.status ? <Text style={small}>{pos.status}</Text> : null}
          </View>
        ) : (
          // No position of your own (not linked yet, or removed): the total is all there is, but it stays secondary.
          <View style={{ gap: 2 }}>
            <Text style={{ ...small, fontWeight: weight.medium }}>{tr("Total")}</Text>
            <Text
              style={[{ color: t.ink2, fontSize: fontSize.subheading, lineHeight: leading.subheading, fontWeight: weight.semibold }, tabularNums]}
              adjustsFontSizeToFit
              numberOfLines={1}
              testID={`group-total-${card.groupId}`}
              accessibilityLabel={said ?? undefined}
            >
              {total}
            </Text>
          </View>
        )}

        <View style={{ borderTopWidth: 1, borderTopColor: t.line, paddingTop: space.sm, flexDirection: 'row', flexWrap: 'wrap', columnGap: space.xs }}>
          {pos ? <Text style={[small, tabularNums]} testID={`group-total-${card.groupId}`} accessibilityLabel={said ? tr("Total {0}", [said]) : undefined}>{tr("Total {0}", [total])}</Text> : null}
          {pos ? <Text style={small}>·</Text> : null}
          <Text style={[small, { flexShrink: 1 }]} numberOfLines={1}>{latest}</Text>
        </View>

        {card.revoked ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <Icon name="removed" size={18} color={t.bad} />
            <Text style={{ flex: 1, color: t.bad, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{tr("Your access to this group was removed")}</Text>
          </View>
        ) : s.status !== 'SYNCED' ? (
          <StatusBadge status={s.status} count={s.count} />
        ) : null}
      </Pressable>
      <View style={{ paddingTop: space.sm, paddingRight: space.xs }}>
        <IconButton icon="more" accessibilityLabel={tr("Options for {0}", [card.name])} onPress={onOptions} testID={`group-options-${card.groupId}`} />
      </View>
    </View>
  );
}
