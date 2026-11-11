import { fromB64url } from '../crypto';
import { AppError, commandError } from '../errors';
import type { Fetch, Jwk } from '../webauth/googleOidc';
import type { AdminEnv } from './env';

// Cloudflare Access sits in front of the admin host as the allowlist/MFA gate. The Worker still verifies the JWT Access adds,
// so a request that somehow bypasses Access (a misrouted hostname, workers.dev) is refused here.
const denied = () => commandError('permission-denied', 'ACCESS_DENIED', 'Not available.');
const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromB64url(part)));

export async function verifyAccessJwt(token: string | null, jwks: Jwk[], expect: { aud: string; iss: string; now: number }): Promise<{ email?: string }> {
  const parts = token?.split('.') ?? [];
  if (parts.length !== 3) throw denied();
  try {
    const header = decode(parts[0]);
    if (header.alg !== 'RS256') throw denied();
    const jwk = jwks.find((k) => k.kid === header.kid && k.kty === 'RSA');
    if (!jwk) throw denied();
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`)))) throw denied();
    const c = decode(parts[1]);
    const aud: unknown[] = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (c.iss !== expect.iss || !aud.includes(expect.aud)) throw denied();
    if (typeof c.exp !== 'number' || c.exp * 1000 <= expect.now) throw denied();
    return typeof c.email === 'string' ? { email: c.email.toLowerCase() } : {};
  } catch (e) {
    throw e instanceof AppError ? e : denied();
  }
}

const JWKS_TTL_MS = 10 * 60_000;
let cached: { url: string; at: number; keys: Jwk[] } | null = null;

async function accessJwks(url: string, fetcher: Fetch, now: number): Promise<Jwk[]> {
  if (cached && cached.url === url && now - cached.at < JWKS_TTL_MS) return cached.keys;
  const res = await fetcher(url);
  const keys = res.ok ? ((await res.json()) as { keys?: Jwk[] }).keys ?? [] : [];
  if (keys.length) cached = { url, at: now, keys };
  return keys;
}
export const resetAccessCache = () => { cached = null; };

/** Throws unless the request carries a valid Access JWT for this application. Unconfigured means closed. Returns the e-mail it proves, if any. */
export async function requireAccess(request: Request, env: AdminEnv, fetcher: Fetch, now: number): Promise<{ email?: string }> {
  const team = env.ACCESS_TEAM_DOMAIN?.trim(), aud = env.ACCESS_AUD?.trim();
  if (!team || !aud) throw denied();
  const base = `https://${team}`;
  const jwks = await accessJwks(`${base}/cdn-cgi/access/certs`, fetcher, now);
  return await verifyAccessJwt(request.headers.get('Cf-Access-Jwt-Assertion'), jwks, { aud, iss: base, now });
}
