// Small device-local share state: the last group a share went to, and clearing
// everything pending (spec 12, 24, 25). Holds a group id only, never share content.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import { getShareBridge } from '../data/shareBridge';
import type { ImportLedger } from '../data/shareInbox';

const RECENT_KEY = 'monisplit.share.recentGroup.v1';
const IMPORTED_KEY = 'monisplit.share.imported.v1';
const LEDGER_MAX = 100;

// Envelope ids already imported on this phone (iOS), so a re-delivered envelope is never shown twice.
// Ids only, never content.
export const importLedger: ImportLedger = {
  async has(id) {
    try {
      const raw = await AsyncStorage.getItem(IMPORTED_KEY);
      const ids = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(ids) && ids.includes(id);
    } catch {
      return false;
    }
  },
  async add(id) {
    try {
      const raw = await AsyncStorage.getItem(IMPORTED_KEY);
      const ids = raw ? (JSON.parse(raw) as unknown) : [];
      const list = Array.isArray(ids) ? ids.filter((v): v is string => typeof v === 'string') : [];
      await AsyncStorage.setItem(IMPORTED_KEY, JSON.stringify([...list.filter((v) => v !== id), id].slice(-LEDGER_MAX)));
    } catch {
      // The envelope is deleted right after this anyway; the ledger is only a second guard.
    }
  },
};

export async function readRecentGroup(uid: string): Promise<string | null> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    const v = raw ? (JSON.parse(raw) as { uid?: unknown; groupId?: unknown }) : null;
    return v && v.uid === uid && typeof v.groupId === 'string' ? v.groupId : null;
  } catch {
    return null;
  }
}

export async function writeRecentGroup(uid: string, groupId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(RECENT_KEY, JSON.stringify({ uid, groupId }));
  } catch {
    // Ordering is a convenience; losing it is harmless.
  }
}

// Forget the shared payload the OS module is holding (cancel, add, failure, expiry).
export function clearIncomingShare(): void {
  try {
    Sharing.clearSharedPayloads();
  } catch {
    // Not available on this platform (web).
  }
}

// Reset / account switch: also forget the recent-group hint.
export async function clearShareState(): Promise<void> {
  clearIncomingShare();
  await AsyncStorage.multiRemove([RECENT_KEY, IMPORTED_KEY]).catch(() => undefined);
  // iOS: the group snapshot and any pending envelope in the App Group go with the data they belong to.
  await getShareBridge()?.clearAll().catch(() => undefined);
}
