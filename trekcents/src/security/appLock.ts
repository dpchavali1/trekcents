// App lock: device biometrics or the phone's screen lock gate the UI. The setting
// lives in AsyncStorage; trip data is untouched. This protects against someone
// borrowing an unlocked phone, not against a rooted device or a stolen file system.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';

const KEY = 'trekcents.appLock.v1';
// Short trips out of the app (a map, a bank app) shouldn't force a prompt each time.
export const RELOCK_AFTER_MS = 30_000;

export async function readLockEnabled(): Promise<boolean> {
  try { return (await AsyncStorage.getItem(KEY)) === '1'; } catch { return false; }
}
export async function writeLockEnabled(on: boolean): Promise<void> {
  if (on) await AsyncStorage.setItem(KEY, '1'); else await AsyncStorage.removeItem(KEY);
}

// True when the phone has a biometric or screen lock the app can ask for.
export async function lockAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch { return false; }
}

export async function authenticate(reason: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: 'Cancel' });
    return r.success;
  } catch { return false; }
}

// Whether coming back to the foreground should lock again.
export function shouldRelock(enabled: boolean, leftAt: number | null, now: number): boolean {
  return enabled && leftAt !== null && now - leftAt >= RELOCK_AFTER_MS;
}
