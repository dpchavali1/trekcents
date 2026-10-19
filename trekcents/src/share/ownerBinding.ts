// iOS owner binding (Capture Engine V2, PR 02b, decision 7). The Share Extension cannot sign in, so the app leaves a
// small file in the App Group saying "this phone is signed in as <hash>, as of <time>". The extension stages a share
// only while that file is fresh and stamps the hash on the envelope; the app imports an envelope only when the hash
// is the current user's. Nothing identifying (uid, email, names) is ever written to the App Group: the hash is
// SHA-256(uid + a random per-install salt), and the salt never leaves app-private storage.
//
// Pure and platform-free (storage is injected) so it is unit-tested without a device.
// The freshness rule below is the tested definition of what ShareStore.swift enforces; keep them identical.

export const BINDING_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
// A clock a little ahead of the app's must not make a fresh binding look "from the future".
export const BINDING_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const UID_HASH = /^[0-9a-f]{64}$/;
const SALT_KEY = 'monisplit.share.ownerSalt.v1';

export interface OwnerBinding { uidHash: string; boundAt: number }
export type BindingState = 'VALID' | 'MISSING' | 'STALE' | 'INVALID';

// What the extension does with the file it found (or did not find).
export function bindingState(raw: unknown, now: number): BindingState {
  if (raw === null || raw === undefined) return 'MISSING';
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'INVALID';
  const { uidHash, boundAt } = raw as Record<string, unknown>;
  if (typeof uidHash !== 'string' || !UID_HASH.test(uidHash) || typeof boundAt !== 'number' || !Number.isFinite(boundAt)) return 'INVALID';
  const age = now - boundAt;
  if (age < -BINDING_CLOCK_SKEW_MS) return 'INVALID';
  return age > BINDING_MAX_AGE_MS ? 'STALE' : 'VALID';
}

// The extension may stage only on VALID; every other state shows "Open MoniSplit once to enable sharing".
export const extensionMayStage = (raw: unknown, now: number): boolean => bindingState(raw, now) === 'VALID';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export interface SaltStore { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> }

// One in-flight salt load per store: the binding writer, the snapshot sync and the inbox gate all ask at first
// launch, and an unguarded get-then-set would give each its own salt (and so a different hash).
const saltLoads = new WeakMap<SaltStore, Promise<string>>();

function loadSalt(store: SaltStore, random: (n: number) => Uint8Array): Promise<string> {
  let p = saltLoads.get(store);
  if (!p) {
    p = readOrCreateSalt(store, random);
    saltLoads.set(store, p);
    // Only in-flight loads are shared; once the salt is stored, later callers read it from the store.
    const forget = () => { saltLoads.delete(store); };
    p.then(forget, forget);
  }
  return p;
}

async function readOrCreateSalt(store: SaltStore, random: (n: number) => Uint8Array): Promise<string> {
  try {
    const have = await store.get(SALT_KEY);
    if (have && /^[0-9a-f]{32,}$/.test(have)) return have;
  } catch {
    // Fall through: a fresh salt only means the hash changes once (pending envelopes of the old hash are left to expire).
  }
  const fresh = hex(random(16));
  await store.set(SALT_KEY, fresh).catch(() => undefined);
  return fresh;
}

export async function ownerHash(uid: string, deps: { sha256Hex: (text: string) => Promise<string>; random: (n: number) => Uint8Array; store: SaltStore }): Promise<string> {
  // The separator keeps (uid, salt) pairs unambiguous.
  return deps.sha256Hex(`${uid}\u0000${await loadSalt(deps.store, deps.random)}`);
}

export interface BindingBridge {
  writeOwnerBinding(uidHash: string): Promise<void>;
  clearOwnerBinding(): Promise<void>;
}

// Sign-in / foreground: (re)write the binding. Signed out: delete it. Never throws (a failure just leaves the old
// binding to go stale, which stops staging; it never allows an unbound capture).
export async function syncOwnerBinding(bridge: BindingBridge, uidHash: string | null): Promise<void> {
  try {
    if (uidHash) await bridge.writeOwnerBinding(uidHash);
    else await bridge.clearOwnerBinding();
  } catch {
    // Best effort.
  }
}
