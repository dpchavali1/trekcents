// "Add a bill photo": explains the permission before asking (spec 2.5) and
// copies the photo into app storage before the expense counts as saved
// (spec 6.4, src/data/receiptFiles.ts).
import React, { useState } from 'react';
import { Linking } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { prepareReceipt, ReceiptTooLargeError } from '../../data/receiptFiles';
import type { LocalReceipt } from '../../data/repo';
import { useAppData } from '../app/AppData';
import { pickPhoto } from './receiptPicker';

export function PhotoSheet({ visible, onClose, onAttached }: { visible: boolean; onClose: () => void; onAttached: (r: LocalReceipt) => void }) {
  const app = useAppData();
  const [busy, setBusy] = useState<'camera' | 'library' | null>(null);
  const [problem, setProblem] = useState<'denied' | string | null>(null);

  async function go(source: 'camera' | 'library') {
    setBusy(source);
    setProblem(null);
    try {
      const r = await pickPhoto(source);
      if (r.kind === 'denied') return setProblem('denied');
      if (r.kind === 'picked') {
        onAttached(await prepareReceipt(r.uri, app.deps.uuid()));
        onClose();
      }
    } catch (e) {
      setProblem(e instanceof ReceiptTooLargeError ? 'That photo is too large even after shrinking. Try a closer shot.' : "Couldn't read that photo. Try another.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet visible={visible} title="Add a bill photo" onClose={onClose} testID="photo-sheet">
      <Body muted>
        The photo is shrunk and its location data removed, then shared only with people in this group. The camera asks for
        permission the first time.
      </Body>
      <Button title="Take a photo" onPress={() => go('camera')} busy={busy === 'camera'} disabled={busy !== null} />
      <Button title="Choose from gallery" tone="secondary" onPress={() => go('library')} busy={busy === 'library'} disabled={busy !== null} />
      {problem === 'denied' ? (
        <Notice tone="warn">
          <Body small>Camera access is off for TrekCents. You can turn it on in Settings, or choose a photo from the gallery.</Body>
          <Button title="Open Settings" tone="secondary" onPress={() => Linking.openSettings()} />
        </Notice>
      ) : problem ? (
        <Notice tone="bad">{problem}</Notice>
      ) : null}
    </Sheet>
  );
}
