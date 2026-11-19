import { tr, useLanguage } from '../../i18n/index';
// Full-screen in-app camera for bill photos. Always opens the rear lens: the system camera app that
// expo-image-picker hands off to may reopen on the front lens on some Android phones. Not a Modal of its
// own: PhotoSheet passes it to Sheet's `takeover`, so it replaces the sheet in the same native Modal.
// A framing guide sits over the live view; after each shot the photo is shown with Retake / Use photo,
// and only "Use photo" hands it to the reader. The camera stays mounted under the preview so Retake is
// instant (no second onCameraReady wait).
import React, { useRef, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { CameraView } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/ui';
import { space } from '../../theme';

const CORNER = 28;
const corner = (pos: object) => ({ position: 'absolute' as const, width: CORNER, height: CORNER, borderColor: '#fff', ...pos });

function FramingGuide({ top, bottom }: { top: number; bottom: number }) {
  return (
    <View pointerEvents="none" testID="camera-frame" style={{ position: 'absolute', left: 0, right: 0, top, bottom, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: 15, fontWeight: '600', textAlign: 'center', paddingHorizontal: space.xl, marginBottom: space.md, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 }}>
        {tr("Fit the whole bill inside the frame")}
      </Text>
      <View style={{ width: '82%', flex: 1, maxHeight: 520 }}>
        <View style={corner({ left: 0, top: 0, borderLeftWidth: 4, borderTopWidth: 4, borderTopLeftRadius: 8 })} />
        <View style={corner({ right: 0, top: 0, borderRightWidth: 4, borderTopWidth: 4, borderTopRightRadius: 8 })} />
        <View style={corner({ left: 0, bottom: 0, borderLeftWidth: 4, borderBottomWidth: 4, borderBottomLeftRadius: 8 })} />
        <View style={corner({ right: 0, bottom: 0, borderRightWidth: 4, borderBottomWidth: 4, borderBottomRightRadius: 8 })} />
      </View>
      <Text style={{ color: '#fff', fontSize: 13, textAlign: 'center', paddingHorizontal: space.xl, marginTop: space.md, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 4 }}>
        {tr("Bills printed in English letters can be read. Hindi and Telugu script can't be read yet.")}
      </Text>
    </View>
  );
}

export function CameraCapture({ onCaptured, onClose }: { onCaptured: (uri: string) => void; onClose: () => void }) {
  useLanguage();
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [shot, setShot] = useState<string | null>(null);

  async function shoot() {
    if (busy || !ready || shot || !camera.current) return;
    setBusy(true);
    setFailed(false);
    try {
      // No shutter click: a bill is often snapped at the table. The on-screen shutter flash still shows the shot.
      // Phones whose region requires the sound (e.g. Japan, Korea) play it regardless.
      const pic = await camera.current.takePictureAsync({ quality: 0.9, skipProcessing: false, shutterSound: false });
      if (pic?.uri) setShot(pic.uri);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const bar = { position: 'absolute' as const, left: 0, right: 0, bottom: 0, paddingBottom: insets.bottom + 16, paddingTop: space.lg, alignItems: 'center' as const, gap: space.md, backgroundColor: 'rgba(0,0,0,0.45)' };

  return (
      <View style={{ flex: 1, backgroundColor: '#000' }} testID="camera-capture">
        <CameraView ref={camera} style={{ flex: 1 }} facing="back" onCameraReady={() => setReady(true)} onMountError={() => setFailed(true)} />
        {shot ? (
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#000' }} testID="camera-preview">
            <Image source={{ uri: shot }} style={{ flex: 1, marginTop: insets.top }} resizeMode="contain" accessibilityLabel={tr("Photo you just took")} testID="camera-preview-image" />
            <View style={bar}>
              <Text style={{ color: '#fff', fontSize: 15, paddingHorizontal: space.xl, textAlign: 'center' }}>{tr("Is the total sharp and easy to read?")}</Text>
              <View style={{ flexDirection: 'row', gap: space.md }}>
                <Button title={tr("Retake")} tone="secondary" onPress={() => setShot(null)} testID="camera-retake" />
                <Button title={tr("Use photo")} onPress={() => onCaptured(shot)} testID="camera-use" />
              </View>
            </View>
          </View>
        ) : (
          <>
            <FramingGuide top={insets.top + 24} bottom={insets.bottom + 200} />
            <View style={bar}>
              {failed ? <Text style={{ color: '#fff', fontSize: 15, paddingHorizontal: space.xl, textAlign: 'center' }}>{tr("Couldn't take the photo. Try again.")}</Text> : null}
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
          </>
        )}
      </View>
  );
}
