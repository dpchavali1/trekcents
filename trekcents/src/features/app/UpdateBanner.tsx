import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { announce, Body, Button, Notice } from '../../components/ui';
import { tr, useLanguage } from '../../i18n/index';
import { space } from '../../theme';
import { findStoreUpdate, nativeStoreUpdate, startStoreUpdate, type StoreUpdateDeps } from './storeUpdate';

// A dismissible note at the top of Home when the store has a newer version. It never blocks the app; a required
// update is MIN_APP_VERSION's update-required screen instead.
export function UpdateBanner({ deps }: { deps?: StoreUpdateDeps }) {
  useLanguage();
  const [store] = useState(() => deps ?? nativeStoreUpdate());
  const [version, setVersion] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (__DEV__ && !deps) return; // dev builds are never on the store
    let live = true;
    void findStoreUpdate(store).then((v) => { if (live) setVersion(v); });
    return () => { live = false; };
  }, [store, deps]);
  useEffect(() => { if (version) announce(tr("A new version of MoniSplit is available.")); }, [version]);
  if (!version) return null;
  const update = async () => {
    setBusy(true);
    setFailed(!(await startStoreUpdate(store)));
    setBusy(false);
  };
  const later = () => { setVersion(null); void store.dismissed.set(version); };
  return (
    <View testID="update-banner">
      <Notice tone="info">
        <Body small>{tr("A new version of MoniSplit is available.")}</Body>
        {failed ? <Body small testID="update-failed">{tr("Couldn't open the update. You can update from the store.")}</Body> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
          <Button title={tr("Update")} tone="secondary" size="sm" busy={busy} onPress={() => void update()} testID="update-start" />
          <Button title={tr("Not now")} tone="quiet" size="sm" onPress={later} testID="update-later" />
        </View>
      </Notice>
    </View>
  );
}
