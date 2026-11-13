// Store update check: Google Play's in-app update API on Android, an App Store lookup on iOS
// (expo-in-app-updates). Never throws: a missing store, a sideloaded build or no network means "no update".
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { isNewerVersion } from '../../config/minVersion';

const DISMISSED_KEY = 'store-update-dismissed';

export interface StoreUpdateDeps {
  check: () => Promise<{ updateAvailable: boolean; storeVersion?: string | null; immediateAllowed?: boolean }>;
  // true asks Play for IMMEDIATE only; undefined lets the native side pick an allowed type (immediate or flexible).
  start: (immediate: true | undefined) => Promise<boolean>;
  currentVersion: () => string | undefined;
  platform: string;
  dismissed: { get: () => Promise<string | null>; set: (version: string) => Promise<void> };
}

export const nativeStoreUpdate = (): StoreUpdateDeps => ({
  // Loaded lazily so web and tests never touch the native module.
  check: () => import('expo-in-app-updates').then((m) => m.checkForUpdate()),
  start: (immediate) => import('expo-in-app-updates').then((m) => m.startUpdate(immediate)),
  currentVersion: () => Constants.expoConfig?.version,
  platform: Platform.OS,
  dismissed: {
    get: () => AsyncStorage.getItem(DISMISSED_KEY),
    set: (version) => AsyncStorage.setItem(DISMISSED_KEY, version),
  },
});

// The store version to offer, or null. Android: Play says an update exists (its storeVersion is a version code, so
// it is not compared). iOS: the App Store's version must be newer than this build. "Not now" hides one version.
export async function findStoreUpdate(deps: StoreUpdateDeps): Promise<string | null> {
  if (deps.platform !== 'android' && deps.platform !== 'ios') return null;
  try {
    const info = await deps.check();
    if (!info.updateAvailable) return null;
    const version = String(info.storeVersion ?? 'latest');
    if (deps.platform === 'ios' && !isNewerVersion(info.storeVersion, deps.currentVersion())) return null;
    if ((await deps.dismissed.get()) === version) return null;
    return version;
  } catch {
    return null;
  }
}

// Settings > About > Check for updates: asked for, so a "Not now" doesn't hide the answer, and a failed lookup is
// reported as unknown rather than "up to date".
export type StoreCheck = 'available' | 'current' | 'unknown';
export async function checkStoreUpdate(deps: StoreUpdateDeps): Promise<StoreCheck> {
  if (deps.platform !== 'android' && deps.platform !== 'ios') return 'unknown';
  try {
    const info = await deps.check();
    if (!info.updateAvailable) return 'current';
    if (deps.platform === 'ios' && !isNewerVersion(info.storeVersion, deps.currentVersion())) return 'current';
    return 'available';
  } catch {
    return 'unknown';
  }
}

// Android: Play's full-screen update, or whichever type Play allows when immediate is not (an explicit IMMEDIATE
// request fails outright in expo-in-app-updates 0.13). The flags are re-read because they can change after the banner
// appeared. iOS: the App Store sheet (the flag is absent there and the argument is ignored).
export async function startStoreUpdate(deps: StoreUpdateDeps): Promise<boolean> {
  try {
    const { immediateAllowed } = await deps.check();
    return await deps.start(immediateAllowed === false ? undefined : true);
  } catch {
    return false;
  }
}
