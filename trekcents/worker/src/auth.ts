import { randomToken, sha256Hex, timingSafeEqual } from './crypto';
import { commandError } from './errors';
import { jwtSecrets, type Env } from './env';
import { signToken, verifyClaims } from './jwt';
import { rateLimit } from './ratelimit';

const HOUR = 3600_000;

// POST /v1/auth/register: a phone becomes an anonymous device identity (docs/CLOUDFLARE_PLAN.md 2.4).
export async function register(env: Env, ip: string, now: number) {
  await rateLimit(env.DB, `register:${ip}`, 20, HOUR, now);
  const uid = crypto.randomUUID();
  const deviceSecret = randomToken(32);
  await env.DB.prepare('INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES (?, ?, ?, ?)')
    .bind(uid, now, now, await sha256Hex(deviceSecret)).run();
  const { token, expiresAt } = await signToken(uid, jwtSecrets(env), now);
  return { uid, deviceSecret, accessToken: token, expiresAt };
}

// POST /v1/auth/refresh: same answer for an unknown uid and a wrong secret.
export async function refresh(env: Env, body: unknown, ip: string, now: number) {
  await rateLimit(env.DB, `refresh:${ip}`, 120, HOUR, now);
  const b = body as { uid?: unknown; deviceSecret?: unknown } | null;
  if (typeof b?.uid !== 'string' || typeof b.deviceSecret !== 'string') {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'uid and deviceSecret are required.');
  }
  const row = await env.DB.prepare('SELECT secret_hash, auth_gen FROM devices WHERE uid = ?').bind(b.uid).first<{ secret_hash: string; auth_gen: number }>();
  const given = await sha256Hex(b.deviceSecret);
  if (!row || !timingSafeEqual(row.secret_hash, given)) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE uid = ?').bind(now, b.uid).run();
  const { token, expiresAt } = await signToken(b.uid, jwtSecrets(env), now, row.auth_gen);
  return { uid: b.uid, accessToken: token, expiresAt };
}

// The verified uid from `Authorization: Bearer <jwt>`; throws AUTH_REQUIRED otherwise. A token is only good while its
// device row exists with the same auth generation, so recovery and account deletion revoke tokens already issued.
export async function authenticate(env: Env, request: Request, now: number): Promise<string> {
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const claims = token ? await verifyClaims(token, jwtSecrets(env), now) : null;
  const device = claims && await env.DB.prepare('SELECT auth_gen FROM devices WHERE uid = ?').bind(claims.uid).first<{ auth_gen: number }>();
  if (!claims || !device || device.auth_gen !== claims.gen) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  return claims.uid;
}
