// App lock: device biometrics or the phone's screen lock gate the UI. The setting
// lives in AsyncStorage; trip data is untouched. This protects against someone
// borrowing an unlocked phone, not against a rooted device or a stolen file system.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';

const KEY = 'trekcents.appLock.v1';
// Short trips out of the app (a map, a bank app) shouldn't force a prompt each time. The owner picks how long
// (Settings > App lock delay); 30 seconds stays the default.
export const RELOCK_AFTER_MS = 30_000;
export const RELOCK_CHOICES = [0, 30_000, 300_000] as const;
const DELAY_KEY = 'trekcents.appLock.delay.v1';

// A stored value outside the choices (or unreadable storage) falls back to the default.
export async function readRelockAfter(): Promise<number> {
  try {
    const raw = await AsyncStorage.getItem(DELAY_KEY);
    const v = Number(raw);
    return raw !== null && (RELOCK_CHOICES as readonly number[]).includes(v) ? v : RELOCK_AFTER_MS;
  } catch { return RELOCK_AFTER_MS; }
}
export async function writeRelockAfter(ms: number): Promise<void> {
  if (ms === RELOCK_AFTER_MS) await AsyncStorage.removeItem(DELAY_KEY); else await AsyncStorage.setItem(DELAY_KEY, String(ms));
}

export async function readLockEnabled(): Promise<boolean> {
  return (await AsyncStorage.getItem(KEY)) === '1';
}
export async function writeLockEnabled(on: boolean): Promise<void> {
  if (on) await AsyncStorage.setItem(KEY, '1'); else await AsyncStorage.removeItem(KEY);
}

// True when the phone has a biometric or screen lock the app can ask for.
export async function lockAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
  } catch { return false; }
}

export async function authenticate(reason: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: 'Cancel' });
    return r.success;
  } catch { return false; }
}

// Whether coming back to the foreground should lock again.
export function shouldRelock(enabled: boolean, leftAt: number | null, now: number, after: number = RELOCK_AFTER_MS): boolean {
  return enabled && leftAt !== null && now - leftAt >= after;
}
