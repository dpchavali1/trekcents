import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { tr } from '../../i18n/index';
import { space } from '../../theme';
import { checkStoreUpdate, nativeStoreUpdate, startStoreUpdate, type StoreCheck, type StoreUpdateDeps } from '../app/storeUpdate';

// Settings > About: ask the store on demand (Home's banner only appears on its own, and "Not now" hides it).
export function UpdateCheck({ deps }: { deps?: StoreUpdateDeps }) {
  const [store] = useState(() => deps ?? nativeStoreUpdate());
  const [result, setResult] = useState<StoreCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const check = async () => {
    setBusy(true); setFailed(false);
    setResult(await checkStoreUpdate(store));
    setBusy(false);
  };
  const update = async () => {
    setBusy(true);
    setFailed(!(await startStoreUpdate(store)));
    setBusy(false);
  };
  return (
    <View style={{ gap: space.sm }} testID="update-check">
      {result === 'available' ? (
        <Notice tone="info">
          <Body small>{tr("A new version of MoniSplit is available.")}</Body>
          {failed ? <Body small testID="update-check-failed">{tr("Couldn't open the update. You can update from the store.")}</Body> : null}
          <Button title={tr("Update")} tone="secondary" size="sm" busy={busy} onPress={() => void update()} testID="update-check-start" />
        </Notice>
      ) : (
        <Button title={tr("Check for updates")} tone="secondary" size="sm" busy={busy} onPress={() => void check()} testID="update-check-run" />
      )}
      {result === 'current' ? <Body muted small testID="update-check-current">{tr("You have the newest version.")}</Body> : null}
      {result === 'unknown' ? <Body muted small testID="update-check-unknown">{tr("Couldn't reach the store. Check your connection, or look for MoniSplit in the store.")}</Body> : null}
    </View>
  );
}
