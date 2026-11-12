// The group name behind an invite, for the sign-in screen (design review DR-5): the one thing the server tells a
// signed-out caller about an invite (worker POST /v1/invites/name). Best effort: null on any failure, and the
// screen then says only that there is an invite.
import { INVITE_TOKEN } from '../domain/groupCommands';
import { parseJoinInput } from '../domain/joinInput';

const TIMEOUT_MS = 8_000;

/** The invite token in a link that opened the app (monisplit://join/… or https://…/join/…), if any. */
export function inviteTokenFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const parsed = parseJoinInput(url);
  return parsed.kind === 'invite' && /\/join\//.test(url) ? parsed.token : null;
}

export async function fetchInviteGroupName(baseUrl: string | null, token: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  if (!baseUrl || !INVITE_TOKEN.test(token)) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(`${baseUrl}/v1/invites/name`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), signal: ctl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json() as { data?: { groupName?: unknown } } | null;
    const name = json?.data?.groupName;
    return typeof name === 'string' && name.trim() ? name : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
