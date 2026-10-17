import { rateLimit } from '../ratelimit';
import { b64url, fromB64url, randomToken, sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { AppError, commandError } from '../errors';
import { upsertIdentity } from './identity';
import { createSession } from './session';
import { mockAuthEnabled } from './mock';

export const FLOW_TTL_MS = 10 * 60_000;
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export interface GoogleClaims { sub: string; email: string; emailVerified: boolean }
export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromB64url(part)));
const denied = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'Google sign-in failed. Try again.');

/** Only same-site absolute paths; anything else (schemes, //host, backslashes, control chars) becomes "/". */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 512) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(raw)) return '/';
  // Never bounce back into the auth plumbing or the API.
  if (/^\/(api|v1)(\/|$)/.test(raw)) return '/';
  return raw;
}

/** Verifies an RS256 Google ID token against the given JWKS. Pure apart from crypto, so tests can sign their own. */
export async function verifyGoogleIdToken(idToken: string, jwks: Jwk[], expect: { aud: string; nonce: string; now: number }): Promise<GoogleClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw denied();
  try {
    const header = decode(parts[0]);
    if (header.alg !== 'RS256') throw denied();
    const jwk = jwks.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) throw denied();
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) throw denied();
    const c = decode(parts[1]);
    const verified = c.email_verified === true || c.email_verified === 'true';
    if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw denied();
    if (c.aud !== expect.aud || typeof c.nonce !== 'string' || !timingSafeEqual(c.nonce, expect.nonce)) throw denied();
    if (typeof c.exp !== 'number' || c.exp * 1000 <= expect.now) throw denied();
    if (typeof c.sub !== 'string' || !c.sub || typeof c.email !== 'string' || !c.email || !verified) throw denied();
    return { sub: c.sub, email: c.email.toLowerCase(), emailVerified: true };
  } catch (e) {
    throw e instanceof AppError ? e : denied();
  }
}

const publicOrigin = (url: URL) => url.origin;
const redirectUri = (url: URL) => `${publicOrigin(url)}/api/v1/auth/google/callback`;
const mock = mockAuthEnabled;

export const googleConfigured = (env: Env) => mock(env) || !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** Public starts write a row each, so bound them per client IP and across the whole deployment (same D1 counter as email codes). */
export const GOOGLE_START_IP_LIMIT = 20, GOOGLE_START_GLOBAL_LIMIT = 600, GOOGLE_START_WINDOW_MS = 60 * 60_000;

export async function startGoogle(env: Env, url: URL, now: number, ip: string, enrollUid: string | null = null): Promise<{ location: string; flowId: string }> {
  if (!googleConfigured(env)) throw commandError('failed-precondition', 'NOT_CONFIGURED', 'Google sign-in is not set up.');
  await rateLimit(env.DB, `google-start-ip:${ip}`, GOOGLE_START_IP_LIMIT, GOOGLE_START_WINDOW_MS, now); // per-IP first so one client can't burn the shared budget
  await rateLimit(env.DB, 'google-start-all', GOOGLE_START_GLOBAL_LIMIT, GOOGLE_START_WINDOW_MS, now);
  const flowId = randomToken(32), state = randomToken(24), nonce = randomToken(24), verifier = randomToken(48);
  const mockEmail = mock(env) ? (url.searchParams.get('mockEmail') ?? 'dev@example.test').toLowerCase().slice(0, 254) : null;
  await env.DB.prepare('INSERT INTO auth_flows (flow_id_hash, kind, state, nonce, pkce_verifier, return_to, mock_email, expires_at, uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(flowId), enrollUid ? 'google-enroll' : 'google', state, nonce, verifier, safeReturnTo(url.searchParams.get('returnTo')), mockEmail, now + FLOW_TTL_MS, enrollUid).run();
  if (mock(env)) return { location: `${redirectUri(url)}?code=mock&state=${state}`, flowId }; // stands in for Google's consent screen
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(url), response_type: 'code', scope: 'openid email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' });
  return { location: `${AUTH_URL}?${q}`, flowId };
}

/** Consumes the flow (single use, even on failure) and returns a new session id plus where to send the browser. */
async function consumeGoogleFlow(env: Env, url: URL, flowId: string | null, now: number, fetcher: Fetch): Promise<{ claims: GoogleClaims; returnTo: string; enrollUid: string | null }> {
  if (!flowId || flowId.length > 128) throw denied();
  const flow = await env.DB.prepare('DELETE FROM auth_flows WHERE flow_id_hash = ? AND kind IN (?, ?) RETURNING kind, state, nonce, pkce_verifier, return_to, mock_email, expires_at, uid')
    
    .bind(await sha256Hex(flowId), 'google', 'google-enroll').first<{ kind: string; state: string; nonce: string; pkce_verifier: string; return_to: string; mock_email: string | null; expires_at: number; uid: string | null }>();
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (!flow || flow.expires_at <= now || !state || !timingSafeEqual(flow.state, state) || !code || code.length > 2048) throw denied();
  let claims: GoogleClaims;
  if (mock(env)) {
    if (code !== 'mock' || !flow.mock_email) throw denied();
    claims = { sub: `mock:${flow.mock_email}`, email: flow.mock_email, emailVerified: true };
  } else {
    const tokenRes = await fetcher(TOKEN_URL, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri(url), grant_type: 'authorization_code', code_verifier: flow.pkce_verifier }),
    });
    const idToken = tokenRes.ok ? ((await tokenRes.json()) as { id_token?: unknown }).id_token : null;
    if (typeof idToken !== 'string') throw denied();
    const jwks = ((await (await fetcher(JWKS_URL)).json()) as { keys?: Jwk[] }).keys ?? [];
    claims = await verifyGoogleIdToken(idToken, jwks, { aud: env.GOOGLE_CLIENT_ID!, nonce: flow.nonce, now }); // Google's tokens are dropped here
  }
  return { claims, returnTo: flow.return_to, enrollUid: flow.kind === 'google-enroll' ? flow.uid : null };
}

export type GoogleOutcome = { kind: 'signin'; sessionId: string; returnTo: string } | { kind: 'enroll'; uid: string; claims: GoogleClaims; returnTo: string };

/** The one registered callback serves both flows. A sign-in gets a new session; "add Google" returns the verified identity and
 *  the account that started it, and the caller must still hold that account's session before anything is linked. */
export async function finishGoogle(env: Env, url: URL, flowId: string | null, now: number, fetcher: Fetch = fetch): Promise<GoogleOutcome> {
  const { claims, returnTo, enrollUid } = await consumeGoogleFlow(env, url, flowId, now, fetcher);
  if (enrollUid) return { kind: 'enroll', uid: enrollUid, claims, returnTo };
  const uid = await upsertIdentity(env, 'google', claims.sub, claims.email, claims.emailVerified, now);
  return { kind: 'signin', sessionId: await createSession(env, uid, now), returnTo };
}
