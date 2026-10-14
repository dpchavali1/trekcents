// Small device-local share state: the last group a share went to, and clearing
// everything pending (spec 12, 24, 25). Holds a group id only, never share content.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Sharing from 'expo-sharing';
import { getShareBridge } from '../data/shareBridge';
import type { ImportLedger } from '../data/shareInbox';

const RECENT_KEY = 'monisplit.share.recentGroup.v1';
const MERCHANT_KEY = 'monisplit.share.merchantGroups.v1';
const IMPORTED_KEY = 'monisplit.share.imported.v1';
const LEDGER_MAX = 100;
const MERCHANT_MAX = 50;
// How many times a merchant must have gone to one group before it is preselected (still changeable).
export const MERCHANT_PRESELECT_AT = 3;
export const MERCHANT_CATEGORY_PRESELECT_AT = 2;

// Spec 10 confidence tiers for a repeated choice: 1 use weak, 2-3 medium, 4+ high. The suggestion is always shown
// before Add; the existing preselect thresholds (category 2, group 3) sit inside the medium tier.
export type MemoryConfidence = 'weak' | 'medium' | 'high';
export const memoryConfidence = (count: number): MemoryConfidence => (count >= 4 ? 'high' : count >= 2 ? 'medium' : 'weak');

interface MerchantEntry { groupId: string; count: number; at: number; categoryId?: string; categoryCount?: number }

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

// merchant -> group the user keeps putting it in. Normalized merchant keys and group ids only,
// never share content; used to suggest a group, never to add anything.
async function readMerchantMap(uid: string): Promise<Record<string, MerchantEntry>> {
  try {
    const raw = await AsyncStorage.getItem(MERCHANT_KEY);
    const v = raw ? (JSON.parse(raw) as { uid?: unknown; entries?: unknown }) : null;
    return v && v.uid === uid && v.entries && typeof v.entries === 'object' ? (v.entries as Record<string, MerchantEntry>) : {};
  } catch {
    return {};
  }
}

export async function readMerchantGroup(uid: string, key: string): Promise<{ groupId: string; count: number } | null> {
  if (!key) return null;
  const e = (await readMerchantMap(uid))[key];
  return e && typeof e.groupId === 'string' && typeof e.count === 'number' ? { groupId: e.groupId, count: e.count } : null;
}

export async function writeMerchantGroup(uid: string, key: string, groupId: string, now: number = Date.now()): Promise<void> {
  if (!key) return;
  try {
    const entries = await readMerchantMap(uid);
    const prev = entries[key];
    entries[key] = {
      ...prev,
      groupId,
      count: prev && prev.groupId === groupId ? Math.min(prev.count + 1, 99) : 1,
      at: now,
    };
    const kept = Object.entries(entries).sort((a, b) => b[1].at - a[1].at).slice(0, MERCHANT_MAX);
    await AsyncStorage.setItem(MERCHANT_KEY, JSON.stringify({ uid, entries: Object.fromEntries(kept) }));
  } catch {
    // A suggestion aid only; losing it is harmless.
  }
}

export async function readMerchantCategory(uid: string, key: string): Promise<{ categoryId: string; count: number } | null> {
  if (!key) return null;
  const e = (await readMerchantMap(uid))[key];
  return e && typeof e.categoryId === 'string' && typeof e.categoryCount === 'number'
    ? { categoryId: e.categoryId, count: e.categoryCount }
    : null;
}

export async function writeMerchantCategory(uid: string, key: string, categoryId: string, now: number = Date.now()): Promise<void> {
  if (!key || !categoryId) return;
  try {
    const entries = await readMerchantMap(uid);
    const prev = entries[key];
    if (!prev) return; // group memory is written first for an accepted share
    entries[key] = {
      ...prev,
      categoryId,
      categoryCount: prev.categoryId === categoryId ? Math.min((prev.categoryCount ?? 0) + 1, 99) : 1,
      at: now,
    };
    const kept = Object.entries(entries).sort((a, b) => b[1].at - a[1].at).slice(0, MERCHANT_MAX);
    await AsyncStorage.setItem(MERCHANT_KEY, JSON.stringify({ uid, entries: Object.fromEntries(kept) }));
  } catch {
    // A suggestion aid only; losing it is harmless.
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
  await AsyncStorage.multiRemove([RECENT_KEY, IMPORTED_KEY, MERCHANT_KEY]).catch(() => undefined);
  // iOS: the group snapshot and any pending envelope in the App Group go with the data they belong to.
  await getShareBridge()?.clearAll().catch(() => undefined);
}
