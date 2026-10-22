import { tr, useLanguage } from '../../i18n/index';
// Full-screen in-app camera for bill photos. Always opens the rear lens: the system camera app that
// expo-image-picker hands off to may reopen on the front lens on some Android phones.
import React, { useRef, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppLock } from '../../security/AppLockGate';
import { Button } from '../../components/ui';

export function CameraCapture({ visible, onCaptured, onClose }: { visible: boolean; onCaptured: (uri: string) => void; onClose: () => void }) {
  useLanguage();
  const insets = useSafeAreaInsets();
  const { locked } = useAppLock();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function shoot() {
    if (busy || !ready || !camera.current) return;
    setBusy(true);
    setFailed(false);
    try {
      const pic = await camera.current.takePictureAsync({ quality: 0.9, skipProcessing: false });
      if (pic?.uri) onCaptured(pic.uri);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible && !locked} animationType="fade" onRequestClose={onClose} statusBarTranslucent onShow={() => setReady(false)}>
      <View style={{ flex: 1, backgroundColor: '#000' }} testID="camera-capture">
        <CameraView ref={camera} style={{ flex: 1 }} facing="back" onCameraReady={() => setReady(true)} onMountError={() => setFailed(true)} />
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom + 16, paddingTop: 16, alignItems: 'center', gap: 12, backgroundColor: 'rgba(0,0,0,0.45)' }}>
          {failed ? <Text style={{ color: '#fff', fontSize: 15, paddingHorizontal: 24, textAlign: 'center' }}>{tr("Couldn't take the photo. Try again.")}</Text> : null}
          <Pressable
            onPress={shoot}
            disabled={!ready || busy}
            accessibilityRole="button"
            accessibilityLabel={tr("Take photo")}
            testID="camera-shutter"
            style={{ width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center', opacity: ready && !busy ? 1 : 0.5 }}
          >
            <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: '#fff' }} />
          </Pressable>
          <Button title={tr("Cancel")} tone="secondary" onPress={onClose} testID="camera-cancel" />
        </View>
      </View>
    </Modal>
  );
}
