import React, { useEffect, useState } from 'react';
import { Body, Button, Heading } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { tr, useLanguage } from '../../i18n/index';
import { readTipState, setTipsOff } from '../app/tipsStore';

// Turns the Home "Tip of the day" card off or back on for this phone.
export function TipsToggle() {
  useLanguage();
  useFeatures();
  const [off, setOff] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void readTipState().then((s) => { if (live) setOff(s.off); });
    return () => { live = false; };
  }, []);
  if (off === null || !isEnabled('dailyTips')) return null;
  const toggle = () => { const next = !off; setOff(next); void setTipsOff(next); };
  return (
    <>
      <Heading level={3}>{tr("Tip of the day")}</Heading>
      <Body muted>{off ? tr("Tips are off. Turn them on to see one short tip on Home each day.") : tr("Home shows one short tip a day about something MoniSplit can do.")}</Body>
      <Button title={off ? tr("Turn on tips") : tr("Turn off tips")} tone="secondary" onPress={toggle} testID="toggle-tips" />
    </>
  );
}
