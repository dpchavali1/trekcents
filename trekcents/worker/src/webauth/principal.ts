import { authenticate } from '../auth';
import type { Env } from '../env';
import { commandError } from '../errors';
import { SESSION_COOKIE, readCookie } from './cookies';
import { csrfMatches, sessionFromRequest } from './session';

export interface Principal { uid: string; authKind: 'native-device' | 'web-session'; sessionId?: string }
export const CSRF_HEADER = 'X-TrekCents-CSRF';
export const EXPECTED_ACCOUNT_HEADER = 'X-Expected-Account';

/**
 * The one place a request becomes a uid. Handlers only ever see `principal.uid`.
 * - Native (bare /v1): bearer only. Cookies are ignored, so web credentials can never reach the native surface.
 * - Web (/api/v1): session cookie, plus CSRF + same Origin + JSON on mutations. A request that also carries a bearer is refused.
 * Either way the request may name the account it was made for (`X-Expected-Account`); the web must. See `requireExpectedAccount`.
 */
export async function resolvePrincipal(env: Env, request: Request, now: number, viaApi: boolean): Promise<Principal> {
  const hasBearer = (request.headers.get('Authorization') ?? '').startsWith('Bearer ');
  const hasCookie = !!readCookie(request, SESSION_COOKIE);
  if (!viaApi || hasBearer) {
    if (viaApi && hasCookie) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Send one credential, not both.');
    const uid = await authenticate(env, request, now);
    requireExpectedAccount(request, uid, false);
    await requireNotLocked(env, uid);
    return { uid, authKind: 'native-device' };
  }
  const session = await sessionFromRequest(env, request, now);
  if (!session) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  requireExpectedAccount(request, session.uid, true);
  await requireNotLocked(env, session.uid);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) await requireMutationGuards(env, request, session.sessionId);
  return { uid: session.uid, authKind: 'web-session', sessionId: session.sessionId };
}

/** An admin-locked account (Phase 6) is refused on every authenticated request, native and web alike. */
export async function requireNotLocked(env: Env, uid: string) {
  if (await env.DB.prepare('SELECT 1 FROM account_locks WHERE uid = ?').bind(uid).first()) {
    throw commandError('permission-denied', 'ACCESS_DENIED', 'This account is locked. Contact support.');
  }
}

export async function requireMutationGuards(env: Env, request: Request, sessionId: string) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin) throw commandError('permission-denied', 'ACCESS_DENIED', 'Request blocked.');
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.');
  if (!(await csrfMatches(env, sessionId, request.headers.get(CSRF_HEADER)))) throw commandError('permission-denied', 'ACCESS_DENIED', 'Request blocked.');
}

/**
 * The account the client believes it is acting as must be the one the credential names (design: "Account switching,
 * offline work, and browser tabs"). A precondition, never authority: the uid always comes from the credential. It stops a
 * stale browser tab whose shared cookie now belongs to someone else, and a phone's write queued under an earlier account.
 * The web always knows its account, so it must send it; phones from before this check send nothing and are let through.
 * Checked before the CSRF guard so a stale tab learns why. Cross-site pages can't set this header without a preflight.
 */
export function requireExpectedAccount(request: Request, uid: string, required: boolean) {
  const expected = request.headers.get(EXPECTED_ACCOUNT_HEADER);
  if (expected === null ? required : expected !== uid) {
    throw commandError('failed-precondition', 'ACCOUNT_CHANGED', 'You are signed in to a different account now. Nothing was changed.');
  }
}
