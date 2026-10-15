import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Card, Heading, IconButton } from '../../components/ui';
import { currentLanguage, tr, useLanguage } from '../../i18n/index';
import { visibleWhatsNew } from '../../help/highlights';
import { space, weight } from '../../theme';
import { markWhatsNewSeen, readWhatsNewDue } from './whatsNewStore';

// A short, dismissible card at the top of Home, shown once per release. It never covers anything or blocks a task.
export function WhatsNewCard() {
  useLanguage();
  const lang = currentLanguage();
  const [due, setDue] = useState(false);
  useEffect(() => {
    let live = true;
    void readWhatsNewDue().then((v) => { if (live) setDue(v); });
    return () => { live = false; };
  }, []);
  const items = visibleWhatsNew('app');
  if (!due || !items.length) return null;
  const dismiss = () => { setDue(false); void markWhatsNewSeen(); };
  return (
    <View testID="whats-new"><Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1 }}><Heading level={3}>{tr("What's new in MoniSplit")}</Heading></View>
        <IconButton icon="close" accessibilityLabel={tr("Dismiss what's new")} onPress={dismiss} testID="whats-new-close" />
      </View>
      {items.map((x) => (
        <View key={x.id} style={{ gap: 2 }} accessible accessibilityLabel={`${x.headline[lang]}. ${x.proof[lang]}`}>
          <Body style={{ fontWeight: weight.semibold }}>{x.headline[lang]}</Body>
          <Body muted small>{x.proof[lang]}</Body>
        </View>
      ))}
      <Body muted small>{tr("Steps for each are in Settings, then Help.")}</Body>
      <Button title={tr("Got it")} size="sm" onPress={dismiss} testID="whats-new-dismiss" />
    </Card></View>
  );
}
