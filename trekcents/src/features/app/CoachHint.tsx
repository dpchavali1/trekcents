import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Body, IconButton, Notice } from '../../components/ui';
import { tr, useLanguage } from '../../i18n/index';
import { space } from '../../theme';
import { markCoachSeen, readCoachDue, type CoachId } from './coachStore';

// A one-line, dismissible hint shown once per device. `when` lets the screen hold it back (urgent notices come first).
export function CoachHint({ id, text, when = true }: { id: CoachId; text: string; when?: boolean }) {
  useLanguage();
  const [due, setDue] = useState(false);
  useEffect(() => {
    let live = true;
    void readCoachDue(id).then((v) => { if (live) setDue(v); });
    return () => { live = false; };
  }, [id]);
  if (!due || !when) return null;
  const dismiss = () => { setDue(false); void markCoachSeen(id); };
  return (
    <View testID={`coach-${id}`}><Notice tone="info">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <View style={{ flex: 1 }}><Body small>{tr(text)}</Body></View>
        <IconButton icon="close" accessibilityLabel={tr("Dismiss tip")} onPress={dismiss} testID={`coach-${id}-close`} />
      </View>
    </Notice></View>
  );
}
