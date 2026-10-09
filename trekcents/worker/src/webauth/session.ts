import { b64url, randomToken, sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { SESSION_COOKIE, readCookie } from './cookies';

export const IDLE_MS = 7 * 86_400_000;
export const ABSOLUTE_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 3_600_000;

const enc = new TextEncoder();
async function hmacB64(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}
export const sessionSecret = (env: Env): string => {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET is not configured');
  return env.SESSION_SECRET;
};
export const hmacWithSecret = (env: Env, domain: string, message: string) => hmacB64(sessionSecret(env), `${domain}:${message}`);

/** Creates a new session. The raw id only ever lives in the cookie; D1 holds its hash, so a DB leak is not a session leak. */
export async function createSession(env: Env, uid: string, now: number): Promise<string> {
  const id = randomToken(32);
  await env.DB.prepare('INSERT INTO web_sessions (session_id_hash, uid, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await sha256Hex(id), uid, now, now, now + IDLE_MS, now + ABSOLUTE_MS).run();
  return id;
}

export interface WebSession { uid: string; sessionId: string }

export async function sessionFromRequest(env: Env, request: Request, now: number): Promise<WebSession | null> {
  const id = readCookie(request, SESSION_COOKIE);
  if (!id || id.length > 128) return null;
  const hash = await sha256Hex(id);
  const row = await env.DB.prepare('SELECT uid, last_seen_at, expires_at, absolute_expires_at, revoked_at FROM web_sessions WHERE session_id_hash = ?')
    .bind(hash).first<{ uid: string; last_seen_at: number; expires_at: number; absolute_expires_at: number; revoked_at: number | null }>();
  if (!row || row.revoked_at !== null || row.expires_at <= now || row.absolute_expires_at <= now) return null;
  const disabled = await env.DB.prepare('SELECT 1 AS x FROM web_identities WHERE uid = ? AND disabled_at IS NOT NULL LIMIT 1').bind(row.uid).first();
  if (disabled) return null;
  if (now - row.last_seen_at >= TOUCH_EVERY_MS) {
    await env.DB.prepare('UPDATE web_sessions SET last_seen_at = ?, expires_at = ? WHERE session_id_hash = ?')
      .bind(now, Math.min(now + IDLE_MS, row.absolute_expires_at), hash).run();
  }
  return { uid: row.uid, sessionId: id };
}

export async function revokeSession(env: Env, sessionId: string, now: number) {
  await env.DB.prepare('UPDATE web_sessions SET revoked_at = ? WHERE session_id_hash = ? AND revoked_at IS NULL').bind(now, await sha256Hex(sessionId)).run();
}

/** Stable per session, so several tabs share one token. Not stored. */
export const csrfToken = (env: Env, sessionId: string) => hmacWithSecret(env, 'csrf', sessionId);
export async function csrfMatches(env: Env, sessionId: string, given: string | null): Promise<boolean> {
  return !!given && timingSafeEqual(await csrfToken(env, sessionId), given);
}
