import React, { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Notice } from '../../components/ui';
import { cloudErrorMessage } from '../../data/session';
import { tr, useLanguage } from '../../i18n/index';
import { space } from '../../theme';
import { useAppData } from '../app/AppData';

// Shown at the top of a "Try with a sample group" group: says it is made up, and deletes it (after a second tap).
export function CloudSampleNotice({ groupId, onDeleted }: { groupId: string; onDeleted: () => void }) {
  useLanguage();
  const app = useAppData();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function remove() {
    setBusy(true);
    setError(null);
    const r = await app.actions.deleteSampleGroup(groupId);
    setBusy(false);
    if (!r.ok) { setError(cloudErrorMessage(r.code, r.reason)); return; }
    app.changed();
    onDeleted();
  }
  return (
    <View testID="cloud-sample-notice"><Notice tone="info">
      <View style={{ gap: space.sm }}>
        <Body small>{tr("This is a sample group with made-up people, so you can see how everything works. Try anything here. Delete it when you are done.")}</Body>
        {confirm ? (
          <>
            <Body small>{tr("Delete this sample group? This can't be undone.")}</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Button title={tr("Delete sample")} tone="danger" size="sm" busy={busy} onPress={() => void remove()} testID="cloud-sample-delete-confirm" />
              <Button title={tr("Cancel")} tone="quiet" size="sm" onPress={() => setConfirm(false)} testID="cloud-sample-delete-cancel" />
            </View>
          </>
        ) : (
          <Button title={tr("Delete sample")} tone="dangerQuiet" size="sm" onPress={() => setConfirm(true)} testID="cloud-sample-delete" />
        )}
        {error ? <Body small>{error}</Body> : null}
      </View>
    </Notice></View>
  );
}
