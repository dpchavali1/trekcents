// Small device-local share state: the last group a share went to, and clearing
// everything pending (spec 12, 24, 25). Holds a group id only, never share content.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';

const RECENT_KEY = 'monisplit.share.recentGroup.v1';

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
  await AsyncStorage.removeItem(RECENT_KEY).catch(() => undefined);
}
