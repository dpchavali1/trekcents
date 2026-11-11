// View-only report links this phone made. The server keeps only a hash of each token, so the full link exists only in
// the reply to whoever made it; keeping it here lets the same person share it again instead of making a new one (the
// group allows 5 live links). Kept in the Keychain/Keystore for this device only (not synced to iCloud Keychain or
// restored onto another phone; Expo leaves SecureStore out of Android backups), per signed-in uid and group.
// Every read is pruned to the server's list, so a revoked, expired or unknown link is dropped, never offered.
// Cleared on account switch/deletion, Sign out, Reset and Remove data. Failures here never block sharing: they read as
// "nothing stored" (clearing is the exception: it throws so the switch cleanup can retry).
import * as SecureStore from 'expo-secure-store';
import type { GuestLinkInfo } from './groupActions';

// `savedAt`: when this phone stored it. A server list requested before then can't know about the link yet.
export interface StoredGuestLink { linkId: string; url: string; expiresAt: number; savedAt?: number }

const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const INDEX = 'guestlinks.index';
// Keys allow letters, digits, ".", "-" and "_".
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_');
const keyOf = (uid: string, groupId: string) => `guestlinks.${safe(uid)}.${safe(groupId)}`;
// A link this close to expiry isn't handed out again: the person receiving it would barely get to use it.
export const MIN_REUSE_MS = 7 * 86_400_000;

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const v = await SecureStore.getItemAsync(key, OPTS);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch { return fallback; }
}

// Every change to storage (remember, prune, clear) runs one at a time, so two read-modify-writes of the index or of
// one group's record can't drop each other's entry, and a clear can't run between a record write and its index entry.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

// The index entry is written before the record, and the record is skipped if the index can't be read or written:
// clearing finds records only through the index, so a record it can't find must never exist. An index entry whose
// record is missing is harmless (deleting it again succeeds). Reading the index fails closed for the same reason.
async function write(uid: string, groupId: string, links: StoredGuestLink[]): Promise<void> {
  const key = keyOf(uid, groupId);
  try {
    if (!links.length) { await SecureStore.deleteItemAsync(key, OPTS); return; }
    const raw = await SecureStore.getItemAsync(INDEX, OPTS);
    const index = raw ? (JSON.parse(raw) as string[]) : [];
    if (!index.includes(key)) await SecureStore.setItemAsync(INDEX, JSON.stringify([...index, key]), OPTS);
    await SecureStore.setItemAsync(key, JSON.stringify(links), OPTS);
  } catch { /* best effort: the link was already shown to the user; at worst it isn't offered again */ }
}

/** Keep a link this phone just made. */
export function rememberGuestLink(uid: string, groupId: string, link: Omit<StoredGuestLink, 'savedAt'>, savedAt: number): Promise<void> {
  return serial(async () => {
    const links = await readJson<StoredGuestLink[]>(keyOf(uid, groupId), []);
    await write(uid, groupId, [...links.filter((l) => l.linkId !== link.linkId), { ...link, savedAt }]);
  });
}

/**
 * The stored links that the server still lists as live (`server`: listGuestLinks for this group, requested at
 * `listedAt`), newest expiry first. Links the list should know about but doesn't are dropped from storage; a link
 * saved after the list was requested is kept (not returned), so a slow, older list can't delete a new link.
 */
export function liveStoredLinks(uid: string, groupId: string, server: readonly GuestLinkInfo[], now: number, listedAt: number): Promise<StoredGuestLink[]> {
  return serial(async () => {
    const live = new Map(server.filter((l) => l.mine && l.revokedAt == null && l.expiresAt > now).map((l) => [l.linkId, l]));
    const listed = new Set(server.map((l) => l.linkId));
    const links = await readJson<StoredGuestLink[]>(keyOf(uid, groupId), []);
    // The server's expiry wins over what was stored.
    const kept = links.filter((l) => live.has(l.linkId)).map((l) => ({ ...l, expiresAt: live.get(l.linkId)!.expiresAt }));
    const newer = links.filter((l) => !listed.has(l.linkId) && (l.savedAt ?? 0) >= listedAt);
    if (kept.length + newer.length !== links.length) await write(uid, groupId, [...kept, ...newer]);
    return kept.sort((a, b) => b.expiresAt - a.expiresAt);
  });
}

/** The stored link to share again, if one has at least MIN_REUSE_MS left. */
export function reusableLink(links: readonly StoredGuestLink[], now: number): StoredGuestLink | null {
  return links.find((l) => l.expiresAt - now >= MIN_REUSE_MS) ?? null;
}

/**
 * Forget every stored link on this phone (account switch/deletion cleanup, Sign out, Reset, Remove data). Unlike the
 * rest of this file it throws: the switch cleanup must fail closed and retry. Every key is tried; a key that could not
 * be deleted stays in the index so the retry can still find it.
 */
export function clearGuestLinks(): Promise<void> {
  return serial(clearAll);
}

async function clearAll(): Promise<void> {
  const raw = await SecureStore.getItemAsync(INDEX, OPTS); // a read failure throws: nothing is deleted blind
  const index = raw ? (JSON.parse(raw) as string[]) : [];
  const failed: string[] = [];
  for (const key of index) {
    try { await SecureStore.deleteItemAsync(key, OPTS); } catch { failed.push(key); }
  }
  if (!failed.length) { await SecureStore.deleteItemAsync(INDEX, OPTS); return; }
  await SecureStore.setItemAsync(INDEX, JSON.stringify(failed), OPTS);
  throw new Error(`Could not delete ${failed.length} stored view-only link(s).`);
}
