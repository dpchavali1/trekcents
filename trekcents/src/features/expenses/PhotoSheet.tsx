import { tr, useLanguage } from '../../i18n/index';
// "Add a bill photo": explains the permission before asking (spec 2.5) and
// copies the photo into app storage before the expense counts as saved
// (spec 6.4, src/data/receiptFiles.ts).
import React, { useRef, useState } from 'react';
import { Linking } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Notice } from '../../components/ui';
import { prepareReceipt, ReceiptTooLargeError } from '../../data/receiptFiles';
import type { LocalReceipt } from '../../data/repo';
import { useAppData } from '../app/AppData';
import { CameraCapture } from './CameraCapture';
import { pickFromLibrary, requestCameraAccess } from './receiptPicker';

export function PhotoSheet({ visible, onClose, onAttached, scan = false, startCamera = false }: { visible: boolean; onClose: () => void; /** `sourceUri` is the photo as picked, for reading the total before it was shrunk for storage. */ onAttached: (r: LocalReceipt, sourceUri: string) => void; /** "Scan bill": read the total first; the photo is kept only if the user says so. */ scan?: boolean; /** Opens the camera as soon as the sheet is up, once (Home > Add expense > Scan bill); the sheet stays behind it for the gallery. */ startCamera?: boolean }) {
  useLanguage();
  const app = useAppData();
  const [busy, setBusy] = useState<'camera' | 'library' | null>(null);
  const [problem, setProblem] = useState<'denied' | string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);

  async function attach(uri: string) {
    try {
      onAttached(await prepareReceipt(uri, app.deps.uuid()), uri);
      onClose();
    } catch (e) {
      setProblem(e instanceof ReceiptTooLargeError ? tr("That photo is too large even after shrinking. Try a closer shot.") : tr("Couldn't read that photo. Try another."));
    }
  }

  async function go(source: 'camera' | 'library') {
    setBusy(source);
    setProblem(null);
    try {
      if (source === 'camera') {
        if (await requestCameraAccess()) setCameraOpen(true);
        else setProblem('denied');
        return;
      }
      const r = await pickFromLibrary();
      if (r.kind === 'picked') await attach(r.uri);
    } catch {
      setProblem(tr("Couldn't read that photo. Try another."));
    } finally {
      setBusy(null);
    }
  }

  // Scan from Home: skip the "Take a photo" tap the first time the sheet comes up. Closing the camera leaves the
  // sheet (and its gallery option) in place, and reopening the sheet later never starts the camera by itself.
  const cameraStarted = useRef(false);
  const autoCamera = () => {
    if (!startCamera || cameraStarted.current) return;
    cameraStarted.current = true;
    void go('camera');
  };

  return (
    <Sheet visible={visible} takeover={cameraOpen ? <CameraCapture onClose={() => setCameraOpen(false)} onCaptured={(uri) => { setCameraOpen(false); void attach(uri); }} /> : undefined} title={scan ? tr("Scan a bill") : tr("Add a bill photo")} onClose={onClose} onShow={autoCamera} testID="photo-sheet">
      <Body muted>{scan
        ? tr("The total is read on this phone. You choose afterwards whether to keep the photo; if you don't, it is deleted. The camera asks for permission the first time.")
        : tr("The photo is shrunk and its location data removed, then shared only with people in this group. The camera asks for permission the first time.")}</Body>
      <Button title={tr("Take a photo")} onPress={() => go('camera')} busy={busy === 'camera'} disabled={busy !== null} />
      <Button title={tr("Choose from gallery")} tone="secondary" onPress={() => go('library')} busy={busy === 'library'} disabled={busy !== null} />
      {problem === 'denied' ? (
        <Notice tone="warn">
          <Body small>{tr("Camera access is off for MoniSplit. You can turn it on in Settings, or choose a photo from the gallery.")}</Body>
          <Button title={tr("Open Settings")} tone="secondary" onPress={() => Linking.openSettings()} />
        </Notice>
      ) : problem ? (
        <Notice tone="bad">{tr(problem)}</Notice>
      ) : null}
    </Sheet>
  );
}
