import React, { useEffect, useState } from 'react';
import { ListRow } from '../../components/ui';
import { isEnabled } from '../../config/features';
import { useFeatures } from '../../config/useFeatures';
import { tr, useLanguage } from '../../i18n/index';
import { readTipState, setTipsOff } from '../app/tipsStore';

// The Home "Tip of the day" on/off switch, as a Settings ListGroup row. Returns null (not a component that renders
// nothing) while loading or when tips are disabled, so the group draws no empty row or extra divider.
export function useTipsRow(): React.ReactElement | null {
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
  return <ListRow icon="flag" label={tr("Tip of the day")} description={tr("One short tip on Home each day")} checked={!off} onPress={toggle} testID="toggle-tips" />;
}
