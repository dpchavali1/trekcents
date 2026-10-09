import { authenticate } from '../auth';
import type { Env } from '../env';
import { commandError } from '../errors';
import { SESSION_COOKIE, readCookie } from './cookies';
import { csrfMatches, sessionFromRequest } from './session';

export interface Principal { uid: string; authKind: 'native-device' | 'web-session'; sessionId?: string }
export const CSRF_HEADER = 'X-TrekCents-CSRF';

/**
 * The one place a request becomes a uid. Handlers only ever see `principal.uid`.
 * - Native (bare /v1): bearer only. Cookies are ignored, so web credentials can never reach the native surface.
 * - Web (/api/v1): session cookie, plus CSRF + same Origin + JSON on mutations. A request that also carries a bearer is refused.
 */
export async function resolvePrincipal(env: Env, request: Request, now: number, viaApi: boolean): Promise<Principal> {
  const hasBearer = (request.headers.get('Authorization') ?? '').startsWith('Bearer ');
  const hasCookie = !!readCookie(request, SESSION_COOKIE);
  if (!viaApi) return { uid: await authenticate(env, request, now), authKind: 'native-device' };
  if (hasBearer && hasCookie) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Send one credential, not both.');
  if (hasBearer) return { uid: await authenticate(env, request, now), authKind: 'native-device' };
  const session = await sessionFromRequest(env, request, now);
  if (!session) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) await requireMutationGuards(env, request, session.sessionId);
  return { uid: session.uid, authKind: 'web-session', sessionId: session.sessionId };
}

export async function requireMutationGuards(env: Env, request: Request, sessionId: string) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin) throw commandError('permission-denied', 'ACCESS_DENIED', 'Request blocked.');
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.');
  if (!(await csrfMatches(env, sessionId, request.headers.get(CSRF_HEADER)))) throw commandError('permission-denied', 'ACCESS_DENIED', 'Request blocked.');
}
