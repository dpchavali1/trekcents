import { normalizeHandle, PAY_METHODS, type PayHandles } from '../../../src/domain/payLinks';

// Per-browser conveniences. Every access is guarded: storage can be blocked, full or absent, and the page must work without it.
// Nothing here is ever sent to the server.

const pinsKey = (uid: string) => `monisplit.pinnedGroups.v1:${uid}`;

export function readPins(uid: string): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(pinsKey(uid)) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch { return new Set(); }
}

/** Returns the new pin set (unchanged on a storage failure, so the UI never claims a pin that was not kept). */
export function setPinned(uid: string, groupId: string, pinned: boolean): Set<string> {
  const pins = readPins(uid);
  const next = new Set(pins);
  if (pinned) next.add(groupId); else next.delete(groupId);
  try { localStorage.setItem(pinsKey(uid), JSON.stringify([...next])); return next; } catch { return pins; }
}

/** Pinned first; the sort is stable so the server order is kept inside each half. */
export const pinnedFirst = <T extends { groupId: string }>(list: readonly T[], pins: ReadonlySet<string>): T[] =>
  [...list].sort((a, b) => Number(pins.has(b.groupId)) - Number(pins.has(a.groupId)));

// Payment destinations are scoped to the account: a handle saved by one person must never appear in another person's reminders.
// The old browser-wide key cannot be attributed to any account, so it is dropped rather than migrated.
const handlesKey = (uid: string) => `monisplit.payHandles.v2:${uid}`;
const LEGACY_HANDLES_KEY = 'monisplit.payHandles.v1';
const dropLegacyHandles = () => { try { localStorage.removeItem(LEGACY_HANDLES_KEY); } catch { /* storage unavailable */ } };

export function readPayHandles(uid: string): PayHandles {
  dropLegacyHandles();
  try {
    const parsed = JSON.parse(localStorage.getItem(handlesKey(uid)) ?? '{}') as Record<string, unknown>;
    const out: PayHandles = {};
    for (const m of PAY_METHODS) {
      const v = typeof parsed[m] === 'string' ? normalizeHandle(m, parsed[m] as string) : null;
      if (v) out[m] = v;
    }
    return out;
  } catch { return {}; }
}

/** False when the browser would not keep it. */
export function writePayHandles(uid: string, handles: PayHandles): boolean {
  dropLegacyHandles();
  try { localStorage.setItem(handlesKey(uid), JSON.stringify(handles)); return true; } catch { return false; }
}

/** On sign-out or account deletion: leave none of this account's payment destinations in a shared browser. */
export function clearPayHandles(uid: string): void {
  dropLegacyHandles();
  try { localStorage.removeItem(handlesKey(uid)); } catch { /* storage unavailable */ }
}
