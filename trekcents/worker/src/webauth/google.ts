import { rateLimit } from '../ratelimit';
import { randomToken, sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { denied, exchangeGoogleCode, googleAuthUrl, pkceChallenge, type Fetch, type GoogleClaims } from './googleOidc';
import { upsertIdentity } from './identity';
import { createSession } from './session';
import { mockAuthEnabled } from './mock';

export { verifyGoogleIdToken, type GoogleClaims, type Jwk } from './googleOidc';

export const FLOW_TTL_MS = 10 * 60_000;
/** Only same-site absolute paths; anything else (schemes, //host, backslashes, control chars) becomes "/". */
export function safeReturnTo(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 512) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(raw)) return '/';
  // Never bounce back into the auth plumbing or the API.
  if (/^\/(api|v1)(\/|$)/.test(raw)) return '/';
  return raw;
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
  const location = googleAuthUrl({ clientId: env.GOOGLE_CLIENT_ID!, redirectUri: redirectUri(url) }, { state, nonce, challenge: await pkceChallenge(verifier) });
  return { location, flowId };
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
    claims = await exchangeGoogleCode(fetcher, { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, redirectUri: redirectUri(url) }, { code, codeVerifier: flow.pkce_verifier, nonce: flow.nonce, now });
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
