import { normalizeHandle, PAY_METHODS, type PayHandles } from '../../../src/domain/payLinks';

// Per-browser conveniences. Every access is guarded: storage can be blocked, full or absent, and the page must work without it.
// Nothing here is ever sent to the server.

const pinsKey = (uid: string) => `monisplit.pinnedGroups.v1:${uid}`;
const HANDLES_KEY = 'monisplit.payHandles.v1';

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

export function readPayHandles(): PayHandles {
  try {
    const parsed = JSON.parse(localStorage.getItem(HANDLES_KEY) ?? '{}') as Record<string, unknown>;
    const out: PayHandles = {};
    for (const m of PAY_METHODS) {
      const v = typeof parsed[m] === 'string' ? normalizeHandle(m, parsed[m] as string) : null;
      if (v) out[m] = v;
    }
    return out;
  } catch { return {}; }
}

/** False when the browser would not keep it. */
export function writePayHandles(handles: PayHandles): boolean {
  try { localStorage.setItem(HANDLES_KEY, JSON.stringify(handles)); return true; } catch { return false; }
}
