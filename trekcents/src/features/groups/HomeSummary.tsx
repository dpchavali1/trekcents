// Home summary (redesign 2026-11-12): your position across groups, the one thing people open the app to see. One row
// per currency (amounts in different currencies are never added together), owed and owe side by side rather than
// netted, because they are different people. Not pressable: each group's card is where you act.
import React from 'react';
import { Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/ui';
import { tr } from '../../i18n/index';
import { formatMoney } from '../../i18n/money';
import { type as fontSize, leading, radius, space, tabularNums, useTheme, weight } from '../../theme';
import { plural } from '../format';
import { HIDDEN_AMOUNT } from './GroupCard';
import type { CurrencySummary } from './homePosition';

const SHOWN = 2;

function Side({ tone, label, minor, groups, currencyCode, hide, testID }: {
  tone: 'good' | 'bad'; label: string; minor: number; groups: number; currencyCode: string; hide: boolean; testID: string;
}) {
  const t = useTheme();
  const color = tone === 'good' ? t.good : t.bad;
  const caption = minor ? tr("in {0}", [plural(groups, 'group')]) : tr("Nothing");
  // One screen-reader stop per side; hidden amounts are spoken as "Amounts hidden", never as bullet characters.
  const amount = hide ? tr("Amounts hidden") : formatMoney(minor, currencyCode);
  return (
    <View accessible accessibilityLabel={`${label}, ${amount}, ${caption}`} style={{ flex: 1, minWidth: 130, gap: 2 }} testID={testID}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <Icon name={tone === 'good' ? 'arrowIn' : 'arrowOut'} size={16} color={color} strokeWidth={2.4} />
        <Text style={{ color, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{`${label} `}</Text>
        {/* The trailing space: Android measures semibold text a little short and clipped "You get back" to "You get". */}
      </View>
      <Text
        style={[{ color: minor ? t.ink : t.ink2, fontSize: fontSize.heading, lineHeight: leading.heading, fontWeight: weight.hero, letterSpacing: -0.3 }, tabularNums]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.7}
      >
        {hide ? HIDDEN_AMOUNT : formatMoney(minor, currencyCode)}
      </Text>
      <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>
        {caption}
      </Text>
    </View>
  );
}

export function HomeSummary({ summary, hide, onToggleHide }: { summary: CurrencySummary[]; hide: boolean; onToggleHide: () => void }) {
  const t = useTheme();
  const shown = summary.slice(0, SHOWN);
  const more = summary.length - shown.length;
  return (
    <View
      style={{ backgroundColor: t.surface2, borderRadius: radius.lg, padding: space.lg, paddingTop: space.sm, gap: space.md }}
      testID="home-summary"
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48 }}>
        <Text style={{ flex: 1, color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>
          {tr("Across your groups")}
        </Text>
        <IconButton
          icon={hide ? 'eyeOff' : 'eye'}
          accessibilityLabel={hide ? tr("Show amounts") : tr("Hide amounts")}
          onPress={onToggleHide}
          testID="home-hide-amounts"
        />
      </View>
      {shown.length === 0 ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }} testID="home-summary-settled">
          <Icon name="check" size={22} color={t.good} strokeWidth={2.4} />
          <Text style={{ flex: 1, color: t.ink, fontSize: fontSize.body, lineHeight: leading.body, fontWeight: weight.semibold }}>
            {tr("All settled. Nobody owes anything.")}
          </Text>
        </View>
      ) : (
        shown.map((s) => (
          <View key={s.currencyCode} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
            <Side tone="good" label={tr("You get back")} minor={s.owedMinor} groups={s.owedGroups} currencyCode={s.currencyCode} hide={hide} testID={`home-summary-owed-${s.currencyCode}`} />
            <View style={{ width: 1, backgroundColor: t.line }} importantForAccessibility="no" accessibilityElementsHidden />
            <Side tone="bad" label={tr("You owe")} minor={s.oweMinor} groups={s.oweGroups} currencyCode={s.currencyCode} hide={hide} testID={`home-summary-owe-${s.currencyCode}`} />
          </View>
        ))
      )}
      {more > 0 ? (
        <Text style={{ color: t.ink2, fontSize: fontSize.small, lineHeight: leading.small }}>
          {more === 1 ? tr("+ 1 more currency, shown on its group cards") : tr("+ {0} more currencies, shown on their group cards", [String(more)])}
        </Text>
      ) : null}
    </View>
  );
}
