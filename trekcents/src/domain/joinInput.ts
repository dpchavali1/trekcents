// What the user pasted into "Join with code" (spec 3.4): a V2 invite link or
// token, or an old V1 group code, which needs an explicit confirmation
// because it grants editor access only (AT-043).
import { INVITE_TOKEN } from './groupCommands';

export const INVITE_SCHEME = 'trekcents';

export type JoinInput = { kind: 'invite'; token: string } | { kind: 'legacy'; code: string } | { kind: 'invalid' };

// Chat apps only make https:// links tappable, so a link is shared through the server's
// /join page when there is one; trekcents:// is what that page (and a bare install) opens.
export function inviteLink(token: string, webBase?: string | null): string {
  if (webBase?.startsWith('https://')) return `${webBase}/join/${token}`;
  return `${INVITE_SCHEME}://join/${token}`;
}

export function parseJoinInput(raw: string): JoinInput {
  const text = raw.trim();
  // A shared message may carry the link inside other words.
  const link = /\/join\/([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.exec(text);
  if (link) return { kind: 'invite', token: link[1] };
  if (INVITE_TOKEN.test(text)) return { kind: 'invite', token: text };
  // V1 codes were shown as "ABCD-1234".
  const code = text.replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z0-9]{8}$/.test(code)) return { kind: 'legacy', code };
  return { kind: 'invalid' };
}
