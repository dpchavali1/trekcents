import { readJson } from './body';
import { tokenKeys, type Env } from './env';
import { verifyClaims } from './jwt';
import { createNativeSession, refreshNativeSession, revokeNativeSession } from './nativeSession';
import { startEmail, verifyEmailCode } from './webauth/email';

/**
 * Phone sign-in routes on the bare /v1 surface (identity isolation 2.2). Email codes are the same codes, limits and
 * address-to-account lookup the web uses, so an address signs in to one account everywhere. Nothing here sets a cookie.
 * Returns null when the path is not one of them.
 */
export async function nativeAuthRoute(env: Env, request: Request, path: string, ip: string, now: number): Promise<Response | null> {
  if (request.method !== 'POST') return null;
  if (path === '/v1/auth/email/start') return Response.json({ data: await startEmail(env, await readJson(request), ip, now) });
  if (path === '/v1/auth/email/verify') {
    const uid = await verifyEmailCode(env, await readJson(request), ip, now);
    return Response.json({ data: await createNativeSession(env, uid, 'email', now) });
  }
  if (path === '/v1/auth/session/refresh') return Response.json({ data: await refreshNativeSession(env, await readJson(request), ip, now) });
  if (path === '/v1/auth/session/logout') {
    // Signing out needs only a valid, unexpired token naming the session; an already revoked session is a no-op.
    const header = request.headers.get('Authorization') ?? '';
    const claims = header.startsWith('Bearer ') ? await verifyClaims(header.slice(7), tokenKeys(env), now) : null;
    if (claims?.sid) await revokeNativeSession(env, claims.sid, now);
    return Response.json({ data: { signedOut: true } });
  }
  return null;
}
