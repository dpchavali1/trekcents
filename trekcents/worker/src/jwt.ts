import { b64url, fromB64url, timingSafeEqual } from './crypto';

const enc = new TextEncoder();
export const TOKEN_TTL_MS = 60 * 60 * 1000;

async function hmac(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}
const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));

// `secrets` is the current secret first, then older ones still accepted during rotation. `environment` is this
// deployment's name; a token carries it as the `env` claim and only the same environment accepts it, so a staging
// token never works in production even if the two ever share a secret (identity isolation I9).
export interface TokenKeys { secrets: string[]; environment: string }

// HS256. `gen` is the device's auth generation; the server rejects a token whose generation is no longer current.
// `sid` names a native session (nativeSession.ts) instead of a device row; such a token is good while that session is live.
export async function signToken(uid: string, keys: TokenKeys, now: number, gen = 0, sid?: string): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = now + TOKEN_TTL_MS;
  const body = `${part({ alg: 'HS256', typ: 'JWT', kid: 0 })}.${part({ sub: uid, iat: Math.floor(now / 1000), exp: Math.floor(expiresAt / 1000), gen, env: keys.environment, ...(sid ? { sid } : {}) })}`;
  const sig = b64url(await crypto.subtle.sign('HMAC', await hmac(keys.secrets[0]), enc.encode(body)));
  return { token: `${body}.${sig}`, expiresAt };
}

// Returns the uid, or null for anything malformed, forged, expired or from another environment.
export async function verifyToken(token: string, keys: TokenKeys, now: number): Promise<string | null> {
  return (await verifyClaims(token, keys, now))?.uid ?? null;
}

// Like verifyToken, plus the auth generation (0 for tokens issued before generations existed).
// A token without `env` (issued before the claim existed) is refused; clients refresh once and carry on.
export async function verifyClaims(token: string, keys: TokenKeys, now: number): Promise<{ uid: string; gen: number; sid?: string } | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0])));
    if (header.alg !== 'HS256') return null;
    const body = `${parts[0]}.${parts[1]}`;
    let ok = false;
    for (const s of keys.secrets) {
      const expected = b64url(await crypto.subtle.sign('HMAC', await hmac(s), enc.encode(body)));
      if (timingSafeEqual(expected, parts[2])) ok = true;
    }
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    if (typeof claims.sub !== 'string' || typeof claims.exp !== 'number' || claims.exp * 1000 <= now) return null;
    if (claims.env !== keys.environment) return null;
    return { uid: claims.sub, gen: typeof claims.gen === 'number' ? claims.gen : 0, ...(typeof claims.sid === 'string' ? { sid: claims.sid } : {}) };
  } catch {
    return null;
  }
}
