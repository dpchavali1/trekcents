import type { Env } from '../env';
import { commandError } from '../errors';
import { FLOW_COOKIE, SESSION_COOKIE, clearCookie, readCookie, setCookie } from './cookies';
import { senderFor, startEmail, verifyEmail } from './email';
import { enrollGoogle, getSignInMethods } from './enroll';
import { finishGoogle, googleConfigured, startGoogle } from './google';
import { redeemWebLink } from './link';
import { createRecoveryCode } from './recovery';
import { requireExpectedAccount, requireMutationGuards } from './principal';
import { ABSOLUTE_MS, csrfToken, revokeSession, sessionFromRequest } from './session';

const redirect = (location: string, ...cookies: string[]) => {
  const h = new Headers({ Location: location });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
};
/** What sign-in methods work right now, so the page can hide the ones that would fail. */
export const authMethods = (env: Env) => ({ email: senderFor(env) !== null, google: googleConfigured(env) });
const sessionCookie = (id: string) => setCookie(SESSION_COOKIE, id, ABSOLUTE_MS / 1000);

/** Web-only auth routes, reachable only through the /api mount. Returns null when the path is not one of them. */
export async function webAuthRoute(env: Env, request: Request, url: URL, ip: string, now: number, readJson: () => Promise<unknown>): Promise<Response | null> {
  const { pathname: p } = url;
  if (request.method === 'GET' && p === '/v1/auth/methods') return Response.json({ data: authMethods(env) });
  if (request.method === 'GET' && p === '/v1/auth/google/start') {
    const { location, flowId } = await startGoogle(env, url, now, ip);
    return redirect(location, setCookie(FLOW_COOKIE, flowId, 600));
  }
  if (request.method === 'GET' && p === '/v1/auth/google/callback') {
    let enrolling = false;
    try {
      const r = await finishGoogle(env, url, readCookie(request, FLOW_COOKIE), now);
      if (r.kind === 'signin') return redirect(r.returnTo, sessionCookie(r.sessionId), clearCookie(FLOW_COOKIE));
      enrolling = true;
      const s = await sessionFromRequest(env, request, now);
      if (!s || s.uid !== r.uid) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
      await enrollGoogle(env, s.uid, r.claims, now);
      return redirect(r.returnTo, clearCookie(FLOW_COOKIE));
    } catch (e) {
      // A browser navigation: send people to a page, never a JSON blob. No detail about why (sign-in); "add Google" says only whether the identity was taken.
      if (!enrolling) return redirect('/sign-in?error=1', clearCookie(FLOW_COOKIE));
      return redirect((e as { code?: string })?.code === 'IDENTITY_IN_USE' ? '/?google=in-use' : '/?google=error', clearCookie(FLOW_COOKIE));
    }
  }
  // "Also sign in with Google" for a signed-in account. A navigation, so it needs the cookie; the flow is bound to that account.
  if (request.method === 'GET' && p === '/v1/auth/google/enroll') {
    const s = await sessionFromRequest(env, request, now);
    if (!s) return redirect('/sign-in', clearCookie(FLOW_COOKIE));
    const { location, flowId } = await startGoogle(env, url, now, ip, s.uid);
    return redirect(location, setCookie(FLOW_COOKIE, flowId, 600));
  }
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
    // A Google account whose verified address also signs in to a different email-code account: the person proved the address,
    // so telling them (a flag only, nothing about that account) is safe, and it explains an empty group list (no merge, I6).
    const elsewhere = await env.DB.prepare(`SELECT 1 FROM web_identities g JOIN web_identities e
        ON e.normalized_email = g.normalized_email AND e.provider = 'email' AND e.uid <> g.uid AND e.disabled_at IS NULL
      WHERE g.uid = ? AND g.provider = 'google' AND g.email_verified = 1 AND g.disabled_at IS NULL LIMIT 1`).bind(s.uid).first();
    return Response.json({ data: { uid: s.uid, email: email?.email ?? null, methods: await getSignInMethods(env, s.uid), emailAccountElsewhere: elsewhere != null, csrfToken: await csrfToken(env, s.sessionId) } });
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
