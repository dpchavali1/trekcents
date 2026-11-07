import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Card, IconButton } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { currentLanguage, tr, useLanguage } from '../../i18n/index';
import { markTipSeen, tipForToday, type Tip, type TipState } from '../../help/tips';
import { space, weight } from '../../theme';
import { readCoachDue } from './coachStore';
import { readTipState, recordTipSeen, subscribeTipState } from './tipsStore';
import { readWhatsNewDue } from './whatsNewStore';

// One feature tip a day on Home. It waits while What's new or the first-group hint is showing, so Home never
// stacks more than one of these, and "Show me how" opens the matching Help answer.
export function TipCard({ today, when = true, onShowHelp }: { today: string; when?: boolean; onShowHelp: (helpId: string) => void }) {
  useLanguage();
  useFeatures();
  const lang = currentLanguage();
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
  return (
    <View testID="tip-card"><Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1 }}><Body small muted style={{ fontWeight: weight.semibold }}>{tr("Tip of the day")}</Body></View>
        <IconButton icon="close" accessibilityLabel={tr("Dismiss tip")} onPress={() => seen(tip)} testID="tip-close" />
      </View>
      <Body testID={`tip-${tip.id}`}>{tip.text[lang]}</Body>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Button title={tr("Show me how")} size="sm" tone="secondary" onPress={() => { seen(tip); onShowHelp(tip.help); }} testID="tip-help" />
        <Button title={tr("Got it")} size="sm" tone="quiet" onPress={() => seen(tip)} testID="tip-dismiss" />
      </View>
    </Card></View>
  );
}
