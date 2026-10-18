import type { Env } from '../env';
import { commandError } from '../errors';
import { SESSION_COOKIE, clearCookie, setCookie } from './cookies';
import { senderFor, startEmail, verifyEmail } from './email';
import { getSignInMethods } from './enroll';
import { redeemWebLink } from './link';
import { createRecoveryCode } from './recovery';
import { requireExpectedAccount, requireMutationGuards } from './principal';
import { ABSOLUTE_MS, csrfToken, revokeSession, sessionFromRequest } from './session';

/** What sign-in methods work right now, so the page can hide the ones that would fail. */
export const authMethods = (env: Env) => ({ email: senderFor(env) !== null });
const sessionCookie = (id: string) => setCookie(SESSION_COOKIE, id, ABSOLUTE_MS / 1000);

/** Web-only auth routes, reachable only through the /api mount. Returns null when the path is not one of them. */
export async function webAuthRoute(env: Env, request: Request, url: URL, ip: string, now: number, readJson: () => Promise<unknown>): Promise<Response | null> {
  const { pathname: p } = url;
  if (request.method === 'GET' && p === '/v1/auth/methods') return Response.json({ data: authMethods(env) });
  if (request.method === 'POST' && p === '/v1/auth/email/start') {
    await requireAnonymousPost(request);
    return Response.json({ data: await startEmail(env, await readJson(), ip, now) });
  }
  if (request.method === 'POST' && p === '/v1/auth/email/verify') {
    await requireAnonymousPost(request);
    const { uid, sessionId } = await verifyEmail(env, await readJson(), ip, now);
    const res = Response.json({ data: { uid, csrfToken: await csrfToken(env, sessionId) } });
    res.headers.append('Set-Cookie', sessionCookie(sessionId));
    return res;
  }
  if (request.method === 'GET' && p === '/v1/auth/session') {
    const s = await sessionFromRequest(env, request, now);
    if (!s) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
    const email = await env.DB.prepare('SELECT normalized_email AS email FROM web_identities WHERE uid = ? ORDER BY last_login_at DESC LIMIT 1').bind(s.uid).first<{ email: string | null }>();
    // methods: what this account can sign in with, so the web can offer "Also sign in with email" (identity 2.5).
    return Response.json({ data: { uid: s.uid, email: email?.email ?? null, methods: await getSignInMethods(env, s.uid), csrfToken: await csrfToken(env, s.sessionId) } });
  }
  if (request.method === 'POST' && p === '/v1/auth/link') {
    const s = await sessionFromRequest(env, request, now);
    if (!s) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
    requireExpectedAccount(request, s.uid, true);
    await requireMutationGuards(env, request, s.sessionId);
    return Response.json({ data: await redeemWebLink(env, s.uid, await readJson(), ip, now) });
  }
  if (request.method === 'POST' && p === '/v1/auth/recovery-code') {
    const s = await sessionFromRequest(env, request, now);
    if (!s) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
    requireExpectedAccount(request, s.uid, true);
    await requireMutationGuards(env, request, s.sessionId);
    return Response.json({ data: await createRecoveryCode(env, s.uid, now) });
  }
  if (request.method === 'POST' && p === '/v1/auth/logout') {
    const s = await sessionFromRequest(env, request, now);
    if (s) { await requireMutationGuards(env, request, s.sessionId); await revokeSession(env, s.sessionId, now); }
    const res = Response.json({ data: { ok: true } }); // same answer with or without a session
    res.headers.append('Set-Cookie', clearCookie(SESSION_COOKIE));
    return res;
  }
  return null;
}

// Login POSTs have no session/CSRF yet; Origin + JSON still block cross-site form posts.
async function requireAnonymousPost(request: Request) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== new URL(request.url).origin) throw commandError('permission-denied', 'ACCESS_DENIED', 'Request blocked.');
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.');
}
