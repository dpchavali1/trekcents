import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { currentLanguage, tr, useLanguage } from '../../i18n/index';
import { markTipSeen, tipForToday, type Tip, type TipState } from '../../help/tips';
import { type as fontSize, leading, radius, space, TOUCH, useTheme, weight } from '../../theme';
import { readCoachDue } from './coachStore';
import { readTipState, recordTipSeen, subscribeTipState } from './tipsStore';
import { readWhatsNewDue } from './whatsNewStore';

// One feature tip a day on Home. It waits while What's new or the first-group hint is showing, so Home never
// stacks more than one of these, and "Show me how" opens the matching Help answer.
export function TipCard({ today, when = true, onShowHelp }: { today: string; when?: boolean; onShowHelp: (helpId: string) => void }) {
  useLanguage();
  useFeatures();
  const lang = currentLanguage();
  const t = useTheme();
  const [state, setState] = useState<TipState | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([readTipState(), readWhatsNewDue(), readCoachDue('firstGroup')]).then(([s, whatsNew, coach]) => {
      if (live) setState(whatsNew || coach ? null : s);
    });
    // Settings can turn tips off or on while this card is mounted. A card held back for What's new or the
    // first-group hint stays held back (null) even when tips are turned on.
    const unsubscribe = subscribeTipState((s) => { if (live) setState((prev) => (prev ? s : prev)); });
    return () => { live = false; unsubscribe(); };
  }, []);
  const tip = state && when && isEnabled('dailyTips') ? tipForToday(state, today) : null;
  if (!tip || !state) return null;
  const seen = (x: Tip) => {
    setState(markTipSeen(state, x.id, today));
    void recordTipSeen(x.id, today);
  };
  // A compact strip (redesign 2026-11-12), not a card: it must not push your groups below the fold. The X dismisses.
  return (
    <View
      testID="tip-card"
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, backgroundColor: t.accentSoft, borderRadius: radius.md, paddingLeft: space.md, paddingVertical: space.xs }}
    >
      <View style={{ paddingTop: space.sm + 2 }}><Icon name="info" size={20} color={t.accent} /></View>
      <View style={{ flex: 1, paddingTop: space.sm, gap: 0 }}>
        <Text accessibilityLabel={`${tr("Tip of the day")}: ${tip.text[lang]}`} style={{ color: t.ink, fontSize: fontSize.small, lineHeight: leading.small }} testID={`tip-${tip.id}`}>
          {tip.text[lang]}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => { seen(tip); onShowHelp(tip.help); }}
          hitSlop={4}
          style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: TOUCH, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
          testID="tip-help"
        >
          <Text style={{ color: t.accent, fontSize: fontSize.small, lineHeight: leading.small, fontWeight: weight.semibold }}>{tr("Show me how")}</Text>
        </Pressable>
      </View>
      <IconButton icon="close" accessibilityLabel={tr("Dismiss tip")} onPress={() => seen(tip)} testID="tip-dismiss" />
    </View>
  );
}
