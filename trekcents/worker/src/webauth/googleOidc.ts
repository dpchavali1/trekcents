import { b64url, fromB64url, timingSafeEqual } from '../crypto';
import { AppError, commandError } from '../errors';

// Google OIDC primitives shared by the consumer sign-in (google.ts) and the admin app (no D1, sessions or env here):
// callers pass their own client, redirect and (optionally) hosted-domain requirement.

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export interface GoogleClaims { sub: string; email: string; emailVerified: boolean; hd?: string }
export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromB64url(part)));
export const denied = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'Google sign-in failed. Try again.');

/** Verifies an RS256 Google ID token against the given JWKS. Pure apart from crypto, so tests can sign their own.
 *  `hd` (optional) requires the token's hosted-domain claim to match; consumer callers leave it unset. */
export async function verifyGoogleIdToken(idToken: string, jwks: Jwk[], expect: { aud: string; nonce: string; now: number; hd?: string }): Promise<GoogleClaims> {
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
    if (expect.hd !== undefined && c.hd !== expect.hd) throw denied();
    return { sub: c.sub, email: c.email.toLowerCase(), emailVerified: true, ...(typeof c.hd === 'string' ? { hd: c.hd } : {}) };
  } catch (e) {
    throw e instanceof AppError ? e : denied();
  }
}

/** S256 PKCE challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

export interface GoogleClient { clientId: string; clientSecret: string; redirectUri: string }

/** The consent-screen URL. `hd` is only a UI hint to Google; the verifier's `hd` check is what enforces it. */
export function googleAuthUrl(client: Pick<GoogleClient, 'clientId' | 'redirectUri'>, p: { state: string; nonce: string; challenge: string; hd?: string }): string {
  const q = new URLSearchParams({ client_id: client.clientId, redirect_uri: client.redirectUri, response_type: 'code', scope: 'openid email', state: p.state, nonce: p.nonce, code_challenge: p.challenge, code_challenge_method: 'S256', prompt: 'select_account', ...(p.hd ? { hd: p.hd } : {}) });
  return `${AUTH_URL}?${q}`;
}

/** Trades the authorization code for an ID token and verifies it. Google's tokens are dropped here; only claims leave. */
export async function exchangeGoogleCode(fetcher: Fetch, client: GoogleClient, p: { code: string; codeVerifier: string; nonce: string; now: number; hd?: string }): Promise<GoogleClaims> {
  const tokenRes = await fetcher(TOKEN_URL, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: p.code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: client.redirectUri, grant_type: 'authorization_code', code_verifier: p.codeVerifier }),
  });
  const idToken = tokenRes.ok ? ((await tokenRes.json()) as { id_token?: unknown }).id_token : null;
  if (typeof idToken !== 'string') throw denied();
  const jwks = ((await (await fetcher(JWKS_URL)).json()) as { keys?: Jwk[] }).keys ?? [];
  return verifyGoogleIdToken(idToken, jwks, { aud: client.clientId, nonce: p.nonce, now: p.now, hd: p.hd });
}
