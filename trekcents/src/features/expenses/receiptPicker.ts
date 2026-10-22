// Picks a bill photo. Permission is asked here, at the point of use, after
// the sheet explained why (spec 2.5); a refusal is reported, not alerted.
// The camera itself is the in-app CameraCapture; only the gallery goes through the system picker.
import { Camera } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';

export type PickResult = { kind: 'picked'; uri: string } | { kind: 'cancelled' } | { kind: 'denied' };

export async function requestCameraAccess(): Promise<boolean> {
  const perm = await Camera.requestCameraPermissionsAsync();
  return perm.granted;
}

export async function pickFromLibrary(): Promise<PickResult> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  const asset = res.canceled ? undefined : res.assets?.[0];
  return asset ? { kind: 'picked', uri: asset.uri } : { kind: 'cancelled' };
}
