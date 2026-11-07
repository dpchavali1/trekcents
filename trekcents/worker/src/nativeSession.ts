import { randomToken, sha256Hex, timingSafeEqual } from './crypto';
import { commandError } from './errors';
import { tokenKeys, type Env } from './env';
import { signToken } from './jwt';
import { log } from './log';
import { refreshCredentialLimit, refreshIpLimit } from './ratelimit';

export const NATIVE_IDLE_MS = 90 * 24 * 3600_000;
// Sliding refresh never ends a session by itself; this does. Measured from created_at (NOT NULL since 0015, so every
// existing session already has a start and simply ages from it: one older than a year signs in again once on deploy).
export const NATIVE_MAX_MS = 365 * 24 * 3600_000;

export interface NativeCredentials { uid: string; sessionId: string; refreshToken: string; accessToken: string; expiresAt: number }

const denied = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');

/** A new session for an account that just proved a login method. The refresh secret is returned once and stored hashed. */
export async function createNativeSession(env: Env, uid: string, method: string, now: number): Promise<NativeCredentials> {
  const sessionId = crypto.randomUUID();
  const refreshToken = randomToken(32);
  await env.DB.prepare(
    'INSERT INTO native_sessions (session_id, uid, auth_method, refresh_hash, created_at, last_used_at, idle_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(sessionId, uid, method, await sha256Hex(refreshToken), now, now, now + NATIVE_IDLE_MS).run();
  const { token, expiresAt } = await signToken(uid, tokenKeys(env), now, 0, sessionId);
  return { uid, sessionId, refreshToken, accessToken: token, expiresAt };
}

/**
 * POST /v1/auth/session/refresh: swaps the current refresh secret for a new one in one conditional update. The previous
 * secret presented again (a copy, or a client that lost the response and retried) revokes the session: the design allows
 * no grace period, so a lost response means signing in again, never a second live credential.
 */
export async function refreshNativeSession(env: Env, body: unknown, ip: string, now: number): Promise<NativeCredentials> {
  await refreshIpLimit(env.DB, ip, now);
  const b = body as { sessionId?: unknown; refreshToken?: unknown } | null;
  if (typeof b?.sessionId !== 'string' || typeof b.refreshToken !== 'string') {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'sessionId and refreshToken are required.');
  }
  const given = await sha256Hex(b.refreshToken);
  // Charged only for the current secret, and before rotating: refusing after the rotation would lose the new secret,
  // and presenting the old one again revokes the session. Anything else falls through to the refusal below.
  const valid = await env.DB.prepare('SELECT 1 AS ok FROM native_sessions WHERE session_id = ? AND refresh_hash = ? AND revoked_at IS NULL')
    .bind(b.sessionId, given).first();
  if (valid) await refreshCredentialLimit(env.DB, `session:${b.sessionId}`, now);
  const next = randomToken(32);
  const rotated = await env.DB.prepare(
    `UPDATE native_sessions SET prev_refresh_hash = refresh_hash, refresh_hash = ?, last_used_at = ?, idle_expires_at = ?
     WHERE session_id = ? AND refresh_hash = ? AND revoked_at IS NULL AND idle_expires_at > ? AND created_at + ? > ? RETURNING uid`,
  ).bind(await sha256Hex(next), now, now + NATIVE_IDLE_MS, b.sessionId, given, now, NATIVE_MAX_MS, now).first<{ uid: string }>();
  if (rotated) {
    const { token, expiresAt } = await signToken(rotated.uid, tokenKeys(env), now, 0, b.sessionId);
    return { uid: rotated.uid, sessionId: b.sessionId, refreshToken: next, accessToken: token, expiresAt };
  }
  const row = await env.DB.prepare('SELECT prev_refresh_hash FROM native_sessions WHERE session_id = ? AND revoked_at IS NULL')
    .bind(b.sessionId).first<{ prev_refresh_hash: string | null }>();
  if (row?.prev_refresh_hash && timingSafeEqual(row.prev_refresh_hash, given)) {
    await revokeNativeSession(env, b.sessionId, now);
    log('native-refresh-reuse');
  }
  throw denied();
}

export async function revokeNativeSession(env: Env, sessionId: string, now: number) {
  await env.DB.prepare('UPDATE native_sessions SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL').bind(now, sessionId).run();
}

/** Throws unless the session is live and belongs to `uid`. Checked on every request, so revocation is immediate. */
export async function requireLiveNativeSession(env: Env, sessionId: string, uid: string, now: number) {
  const row = await env.DB.prepare('SELECT uid FROM native_sessions WHERE session_id = ? AND revoked_at IS NULL AND idle_expires_at > ? AND created_at + ? > ?')
    .bind(sessionId, now, NATIVE_MAX_MS, now).first<{ uid: string }>();
  if (!row || row.uid !== uid) throw denied();
}
