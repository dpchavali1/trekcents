// Picks a bill photo. Permission is asked here, at the point of use, after
// the sheet explained why (spec 2.5); a refusal is reported, not alerted.
import * as ImagePicker from 'expo-image-picker';

export type PickResult = { kind: 'picked'; uri: string } | { kind: 'cancelled' } | { kind: 'denied' };

export async function pickPhoto(source: 'camera' | 'library'): Promise<PickResult> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { kind: 'denied' };
  }
  const res =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  const asset = res.canceled ? undefined : res.assets?.[0];
  return asset ? { kind: 'picked', uri: asset.uri } : { kind: 'cancelled' };
}
