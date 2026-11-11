import { b64url, fromB64url, randomToken, sha256Hex, timingSafeEqual } from '../crypto';
import { commandError } from '../errors';
import { clearCookie, readCookie, setCookie } from '../webauth/cookies';
import { exchangeGoogleCode, googleAuthUrl, pkceChallenge, type Fetch, type GoogleClient } from '../webauth/googleOidc';
import { writeAudit } from './audit';
import { adminEnvName, type AdminEnv } from './env';

export const ADMIN_ROLES = ['SUPPORT_READONLY', 'SUPPORT_OPERATOR', 'OPERATIONS_ADMIN', 'SECURITY_ADMIN'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export const roleAtLeast = (have: AdminRole, need: AdminRole) => ADMIN_ROLES.indexOf(have) >= ADMIN_ROLES.indexOf(need);

// Different names from the consumer's cookies; they are also on a different host, which is what actually keeps them apart.
export const ADMIN_SESSION_COOKIE = '__Host-ms_admin_session';
export const ADMIN_FLOW_COOKIE = '__Host-ms_admin_flow';
export const SESSION_TTL_MS = 4 * 60 * 60_000;
const FLOW_TTL_SEC = 600;
export const CALLBACK_PATH = '/admin-api/v1/auth/callback';

export interface AdminSession { adminId: string; email: string; role: AdminRole; sessionHash: string; reauthAt: number; expiresAt: number }

const unauthenticated = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign in required.');
const googleClient = (env: AdminEnv): GoogleClient => ({ clientId: env.ADMIN_GOOGLE_CLIENT_ID, clientSecret: env.ADMIN_GOOGLE_CLIENT_SECRET, redirectUri: env.ADMIN_ORIGIN + CALLBACK_PATH });

async function hmac(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}

/** Per-session CSRF token: derived from the session's hash, so it needs no storage and dies with the session. */
export const csrfToken = (env: AdminEnv, sessionHash: string) => hmac(env.ADMIN_SESSION_SECRET, `csrf:${sessionHash}`);

type Flow = { state: string; nonce: string; verifier: string; reauth?: string };
async function sealFlow(env: AdminEnv, flow: Flow & { exp: number }): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(flow)));
  return `${body}.${await hmac(env.ADMIN_SESSION_SECRET, `flow:${body}`)}`;
}
async function openFlow(env: AdminEnv, value: string | null, now: number): Promise<Flow | null> {
  const [body, mac] = value?.split('.') ?? [];
  if (!body || !mac || !timingSafeEqual(mac, await hmac(env.ADMIN_SESSION_SECRET, `flow:${body}`))) return null;
  try {
    const f = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return typeof f.state === 'string' && typeof f.nonce === 'string' && typeof f.verifier === 'string' && (f.reauth === undefined || typeof f.reauth === 'string') && f.exp > now ? f : null;
  } catch { return null; }
}

/** Step 1: redirect to Google. State, nonce and PKCE verifier ride in a signed, HttpOnly, short-lived cookie. */
export async function startLogin(env: AdminEnv, now: number): Promise<Response> {
  const flow = { state: randomToken(16), nonce: randomToken(16), verifier: randomToken(32), exp: now + FLOW_TTL_SEC * 1000 };
  const url = googleAuthUrl(googleClient(env), { state: flow.state, nonce: flow.nonce, challenge: await pkceChallenge(flow.verifier) });
  return new Response(null, { status: 302, headers: { Location: url, 'Set-Cookie': setCookie(ADMIN_FLOW_COOKIE, await sealFlow(env, flow), FLOW_TTL_SEC) } });
}

/**
 * Re-authentication in place (spec 26): same Google flow, but with prompt=login so Google asks for credentials again, and it must prove the
 * same account that is signed in. The session is kept; only its reauth_at moves, which is what requireRecentAuth reads.
 */
export async function startReauth(request: Request, env: AdminEnv, now: number): Promise<Response> {
  const session = await loadSession(request, env, now);
  if (!session) throw unauthenticated();
  const flow = { state: randomToken(16), nonce: randomToken(16), verifier: randomToken(32), reauth: session.sessionHash, exp: now + FLOW_TTL_SEC * 1000 };
  const url = new URL(googleAuthUrl(googleClient(env), { state: flow.state, nonce: flow.nonce, challenge: await pkceChallenge(flow.verifier) }));
  url.searchParams.set('prompt', 'login');
  return new Response(null, { status: 302, headers: { Location: url.toString(), 'Set-Cookie': setCookie(ADMIN_FLOW_COOKIE, await sealFlow(env, flow), FLOW_TTL_SEC) } });
}

interface AdminRow { admin_id: string; email: string; google_sub: string | null; role: AdminRole; disabled_at: number | null }

/** Step 2: Google redirects back. Only an admin already in admin_users gets a session; everyone else gets the same refusal. */
export async function finishLogin(request: Request, env: AdminEnv, fetcher: Fetch, now: number, requestId: string): Promise<Response> {
  const url = new URL(request.url);
  const flow = await openFlow(env, readCookie(request, ADMIN_FLOW_COOKIE), now);
  const deny = async (reasonCode: string, adminId: string | null = null, role: AdminRole | null = null) => {
    await writeAudit(env.DB, { adminId, role, action: 'auth.login_denied', reasonCode, requestId }, now);
    throw unauthenticated();
  };
  const code = url.searchParams.get('code'), state = url.searchParams.get('state');
  if (!flow || !code || !state || !timingSafeEqual(state, flow.state)) return deny('BAD_FLOW');

  let claims;
  try {
    claims = await exchangeGoogleCode(fetcher, googleClient(env), { code, codeVerifier: flow.verifier, nonce: flow.nonce, now });
  } catch { return deny('GOOGLE_REJECTED'); }

  if (flow.reauth) {
    // Google's redirect back is a cross-site navigation, so the SameSite=Strict session cookie is not sent here. The sealed flow
    // cookie (Lax) names the session that started it; that session must still be live, and Google must vouch for its bound account.
    const session = await sessionByHash(env, flow.reauth, now);
    const bound = session
      ? await env.DB.prepare('SELECT 1 AS ok FROM admin_users WHERE admin_id = ? AND google_sub = ?').bind(session.adminId, claims.sub).first()
      : null;
    if (!session || !bound) return deny('REAUTH_MISMATCH', session?.adminId ?? null, session?.role ?? null);
    await env.DB.prepare('UPDATE admin_sessions SET reauth_at = ? WHERE session_hash = ?').bind(now, session.sessionHash).run();
    await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'auth.reauth', requestId }, now);
    return new Response(null, { status: 302, headers: { Location: '/app/', 'Set-Cookie': clearCookie(ADMIN_FLOW_COOKIE) } });
  }

  let admin = await env.DB.prepare('SELECT * FROM admin_users WHERE google_sub = ?').bind(claims.sub).first<AdminRow>();
  let bound = false;
  if (!admin) {
    // First sign-in of a seeded admin: bind this Google account to the row whose e-mail it proves. Atomic on google_sub IS NULL.
    const seeded = await env.DB.prepare('SELECT * FROM admin_users WHERE email = ? AND google_sub IS NULL AND disabled_at IS NULL').bind(claims.email).first<AdminRow>();
    if (!seeded) return deny('NOT_ALLOWLISTED');
    const res = await env.DB.prepare('UPDATE admin_users SET google_sub = ? WHERE admin_id = ? AND google_sub IS NULL').bind(claims.sub, seeded.admin_id).run();
    if (!res.meta.changes) return deny('NOT_ALLOWLISTED');
    admin = { ...seeded, google_sub: claims.sub };
    bound = true;
  }
  if (admin.disabled_at !== null) return deny('DISABLED', admin.admin_id, admin.role);
  if (bound) await writeAudit(env.DB, { adminId: admin.admin_id, role: admin.role, action: 'admin.bind_identity', targetType: 'admin', targetId: admin.admin_id, requestId }, now);
  return issueSession(env, admin, now, requestId, now, 'google');
}

export const START_PATH = '/admin-api/v1/auth/start';

/**
 * Single sign-in: Cloudflare Access has already proved this e-mail on every request, so an enabled admin whose Google account
 * is already bound (first sign-in still goes through Google) gets a session without a second Google screen. Its reauth_at is
 * 0: destructive actions still need "Confirm it is you" (Google, prompt=login, same bound account). Anyone else, or a token
 * without an e-mail, falls through to the Google flow.
 */
export async function accessLogin(env: AdminEnv, email: string | undefined, now: number, requestId: string): Promise<Response> {
  const admin = email
    ? await env.DB.prepare('SELECT * FROM admin_users WHERE lower(email) = ? AND google_sub IS NOT NULL AND disabled_at IS NULL').bind(email).first<AdminRow>()
    : null;
  if (!admin) return new Response(null, { status: 302, headers: { Location: START_PATH } });
  return issueSession(env, admin, now, requestId, 0, 'cloudflare-access');
}

async function issueSession(env: AdminEnv, admin: AdminRow, now: number, requestId: string, reauthAt: number, via: string): Promise<Response> {
  const token = randomToken(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO admin_sessions (session_hash, admin_id, env, created_at, expires_at, reauth_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(await sha256Hex(token), admin.admin_id, adminEnvName(env), now, now + SESSION_TTL_MS, reauthAt),
  ]);
  await writeAudit(env.DB, { adminId: admin.admin_id, role: admin.role, action: 'auth.login', after: { via }, requestId }, now);
  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', setCookie(ADMIN_SESSION_COOKIE, token, SESSION_TTL_MS / 1000).replace('SameSite=Lax', 'SameSite=Strict'));
  headers.append('Set-Cookie', clearCookie(ADMIN_FLOW_COOKIE));
  return new Response(null, { status: 302, headers });
}

/** The live session for this request, or null. Expired, other-environment, disabled-admin and unknown cookies all read as none. */
export async function loadSession(request: Request, env: AdminEnv, now: number): Promise<AdminSession | null> {
  const token = readCookie(request, ADMIN_SESSION_COOKIE);
  if (!token) return null;
  return sessionByHash(env, await sha256Hex(token), now);
}

async function sessionByHash(env: AdminEnv, hash: string, now: number): Promise<AdminSession | null> {
  const row = await env.DB.prepare(
    `SELECT s.admin_id, s.reauth_at, s.expires_at, u.email, u.role FROM admin_sessions s JOIN admin_users u ON u.admin_id = s.admin_id
     WHERE s.session_hash = ? AND s.env = ? AND s.expires_at > ? AND u.disabled_at IS NULL AND u.google_sub IS NOT NULL`,
  ).bind(hash, adminEnvName(env), now).first<{ admin_id: string; reauth_at: number; expires_at: number; email: string; role: AdminRole }>();
  return row ? { adminId: row.admin_id, email: row.email, role: row.role, sessionHash: hash, reauthAt: row.reauth_at, expiresAt: row.expires_at } : null;
}

export const endSession = (env: AdminEnv, s: AdminSession) => env.DB.prepare('DELETE FROM admin_sessions WHERE session_hash = ?').bind(s.sessionHash).run();
