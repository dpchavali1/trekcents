// View-only report links this browser tab made, so "Copy with view-only link" shares the same link again instead of
// spending one of the group's 5 live links on every copy (the phone does the same with guestLinkStore). The server keeps
// only a hash of each token, so the full link exists only in the create reply.
// Held in memory only (never localStorage): gone on reload, per signed-in uid and group, and cleared on sign-out and
// account change. Before reuse the link is checked against the server's list, so a revoked, expired or unknown link is
// dropped, never offered; if the list can't be read the link isn't trusted and a new one is made. If the account
// changes while the list is read, the copy stops: a link is never made as whoever is signed in now.
import { call, type ApiError } from '../auth/api';

interface GuestLinkInfo { linkId: string; mine: boolean; expiresAt: number; revokedAt: number | null }
interface Held { linkId: string; url: string; expiresAt: number }

// A link this close to expiry isn't handed out again: the person receiving it would barely get to use it.
export const MIN_REUSE_MS = 7 * 86_400_000;

const held = new Map<string, Held>();
let generation = 0;
const keyOf = (uid: string, groupId: string) => `${uid}\n${groupId}`;

/** The person declined to make a new link at the confirm step. */
export const LINK_CANCELLED = 'LINK_CANCELLED';

/**
 * The view-only link to share for this group: a still-live one this tab made, or a new 30-day link. Before a new link
 * is made, `confirmNew` (when given) must answer true, else this throws `{ code: LINK_CANCELLED }`.
 */
export async function shareableGuestLink(uid: string, groupId: string, origin: string, now = Date.now(), confirmNew?: () => Promise<boolean>): Promise<string> {
  const key = keyOf(uid, groupId);
  const started = generation;
  const mine = held.get(key);
  if (mine) {
    let listed: GuestLinkInfo[] | null = null;
    try { const r = await call<GuestLinkInfo[]>('v2ListGuestLinks', { groupId }); listed = Array.isArray(r) ? r : null; }
    catch (e) { if ((e as ApiError | null)?.code === 'STALE_ACCOUNT') throw e; listed = null; }
    if (generation !== started) throw { status: 0, code: 'STALE_ACCOUNT' } satisfies ApiError;
    const live = listed?.find((l) => l.linkId === mine.linkId && l.mine && l.revokedAt == null);
    if (live && live.expiresAt - now >= MIN_REUSE_MS && held.get(key) === mine) return mine.url;
    if (held.get(key) === mine) held.delete(key);
  }
  if (confirmNew) {
    if (!(await confirmNew())) throw { status: 0, code: LINK_CANCELLED } satisfies ApiError;
    if (generation !== started) throw { status: 0, code: 'STALE_ACCOUNT' } satisfies ApiError;
  }
  const r = await call<{ linkId: string; token: string; expiresAt: number }>('v2CreateGuestLink', { groupId, ttlDays: 30 });
  const url = `${origin}/g/${r.token}`;
  // A sign-out or account change during the request must not leave the new link held for the next account.
  if (generation === started) held.set(key, { linkId: r.linkId, url, expiresAt: r.expiresAt });
  return url;
}

/** Forget every held link (sign-out, session expiry, account change). */
export function clearHeldGuestLinks(): void {
  generation++;
  held.clear();
}
