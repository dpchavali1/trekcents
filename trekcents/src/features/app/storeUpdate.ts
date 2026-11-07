// Store update check: Google Play's in-app update API on Android, an App Store lookup on iOS
// (expo-in-app-updates). Never throws: a missing store, a sideloaded build or no network means "no update".
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { isNewerVersion } from '../../config/minVersion';

const DISMISSED_KEY = 'store-update-dismissed';

export interface StoreUpdateDeps {
  check: () => Promise<{ updateAvailable: boolean; storeVersion?: string | null }>;
  start: (immediate: boolean) => Promise<boolean>;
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

// Android: Play's full-screen update (falls back to flexible when immediate is not allowed). iOS: the App Store sheet.
export async function startStoreUpdate(deps: StoreUpdateDeps): Promise<boolean> {
  try {
    return await deps.start(true);
  } catch {
    return false;
  }
}
