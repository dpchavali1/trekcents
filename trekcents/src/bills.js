import { Alert, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Manip from 'expo-image-manipulator';

// Firestore documents are limited to 1 MiB, so every bill photo is shrunk first.
async function shrink(uri, width, compress) {
  const ctx = Manip.ImageManipulator.manipulate(uri);
  ctx.resize({ width, height: null });
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: Manip.SaveFormat.JPEG, compress, base64: true });
  return 'data:image/jpeg;base64,' + out.base64;
}

// source: 'camera' or 'library'. Returns { uri, data } or null if cancelled.
export async function pickBill(source) {
  let res;
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Camera access needed',
        'Allow camera access in Settings to photograph a bill.',
        [{ text: 'Not now', style: 'cancel' }, { text: 'Open Settings', onPress: () => Linking.openSettings() }],
      );
      return null;
    }
    res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
  } else {
    res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  }
  if (res.canceled || !res.assets || !res.assets[0]) return null;
  const uri = res.assets[0].uri;
  let data = await shrink(uri, 1000, 0.55);
  if (data.length > 750000) data = await shrink(uri, 700, 0.4);
  if (data.length > 900000) throw new Error('That photo is too large to attach. Try a closer, clearer shot.');
  return { uri, data };
}
