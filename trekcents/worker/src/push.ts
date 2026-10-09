// FCM push (HTTP v1) from the Worker. Best effort: a failed push never fails the request that caused it.
import { b64url } from './crypto';
import type { Env } from './env';
import { commandError } from './errors';

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

interface ServiceAccount { project_id: string; client_email: string; private_key: string }
let cached: { token: string; exp: number } | null = null;

function account(env: Env): ServiceAccount | null {
  if (!env.FCM_SERVICE_ACCOUNT) return null;
  try {
    const a = JSON.parse(env.FCM_SERVICE_ACCOUNT) as ServiceAccount;
    return a.project_id && a.client_email && a.private_key ? a : null;
  } catch {
    return null;
  }
}

async function accessToken(sa: ServiceAccount, now: number): Promise<string> {
  if (cached && cached.exp - 60_000 > now) return cached.token;
  const pem = sa.private_key.replace(/-----[A-Z ]+-----|\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));
  const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
  const sig = b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(body)));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${sig}` }),
  });
  if (!res.ok) throw new Error(`FCM auth ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, exp: now + j.expires_in * 1000 };
  return cached.token;
}

export interface PushMessage { title: string; body: string; data?: Record<string, string> }

const BATCH = 20;
const MAX_TOKENS_PER_UID = 10;
const STALE_MS = 90 * 24 * 3600 * 1000;

// Posts one message. Returns 'auth' when FCM rejected our bearer, so the caller can refresh it; dead tokens are deleted here.
async function sendOne(env: Env, sa: ServiceAccount, bearer: string, token: string, msg: PushMessage): Promise<'ok' | 'auth' | 'failed'> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title: msg.title, body: msg.body }, data: msg.data ?? {},
      android: { priority: 'HIGH', notification: { channel_id: 'default' } } } }),
  });
  if (res.ok) return 'ok';
  if (res.status === 401 || res.status === 403) return 'auth';
  if (res.status === 404 || res.status === 400) {
    const err = (await res.json().catch(() => null)) as { error?: { details?: { errorCode?: string }[]; status?: string } } | null;
    const code = err?.error?.details?.find((d) => d.errorCode)?.errorCode ?? err?.error?.status;
    if (code === 'UNREGISTERED' || code === 'NOT_FOUND') {
      await env.DB.prepare('DELETE FROM push_tokens WHERE token = ?').bind(token).run();
      return 'ok';
    }
  }
  console.error('push send failed', res.status);
  return 'failed';
}

// Sends in bounded batches; returns the tokens whose send hit an auth error. One bad send never affects the others.
async function sendAll(env: Env, sa: ServiceAccount, bearer: string, tokens: string[], msg: PushMessage): Promise<string[]> {
  const authFailed: string[] = [];
  for (let i = 0; i < tokens.length; i += BATCH) {
    const chunk = tokens.slice(i, i + BATCH);
    const out = await Promise.allSettled(chunk.map((t) => sendOne(env, sa, bearer, t, msg)));
    out.forEach((r, j) => {
      if (r.status === 'fulfilled' && r.value === 'auth') authFailed.push(chunk[j]);
      else if (r.status === 'rejected') console.error('push send error', r.reason instanceof Error ? r.reason.message : r.reason);
    });
  }
  return authFailed;
}

// Sends to every token; tokens FCM says are dead are deleted. An auth rejection drops the cached bearer and retries once. Never throws.
export async function sendPush(env: Env, tokens: string[], msg: PushMessage, now: number): Promise<void> {
  const sa = account(env);
  if (!sa || tokens.length === 0) return;
  try {
    const retry = await sendAll(env, sa, await accessToken(sa, now), tokens, msg);
    if (retry.length > 0) {
      cached = null;
      await sendAll(env, sa, await accessToken(sa, now), retry, msg);
    }
  } catch (e) {
    cached = null;
    console.error('push failed', e instanceof Error ? e.message : e);
  }
}

// Tokens of the group's other live members.
export async function memberTokens(env: Env, groupId: string, exceptUid: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.token FROM push_tokens t JOIN access a ON a.uid = t.uid
     WHERE a.group_id = ? AND a.revoked_at IS NULL AND a.uid != ?`).bind(groupId, exceptUid).all<{ token: string }>();
  return results.map((r) => r.token);
}

// Tokens of these accounts, if they are still live members of the group.
export async function uidTokens(env: Env, groupId: string, uids: string[]): Promise<string[]> {
  if (uids.length === 0) return [];
  const { results } = await env.DB.prepare(
    `SELECT t.token FROM push_tokens t JOIN access a ON a.uid = t.uid
     WHERE a.group_id = ? AND a.revoked_at IS NULL AND a.uid IN (SELECT value FROM json_each(?))`)
    .bind(groupId, JSON.stringify(uids)).all<{ token: string }>();
  return results.map((r) => r.token);
}

const str = (v: unknown) => (typeof v === 'string' && v.length >= 20 && v.length <= 4096 ? v : null);

export async function registerPushToken(env: Env, uid: string, data: unknown, now: number) {
  const token = str((data as { token?: unknown } | null)?.token);
  if (!token) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'token is required.');
  // A token belongs to whoever registered it last (one phone, one signed-in identity).
  await env.DB.prepare(
    'INSERT INTO push_tokens (token, uid, updated_at) VALUES (?, ?, ?) ON CONFLICT (token) DO UPDATE SET uid = excluded.uid, updated_at = excluded.updated_at')
    .bind(token, uid, now).run();
  // Bound the table: drop long-idle tokens, and keep only a uid's newest few.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM push_tokens WHERE updated_at < ?').bind(now - STALE_MS),
    env.DB.prepare(`DELETE FROM push_tokens WHERE uid = ? AND token NOT IN
      (SELECT token FROM push_tokens WHERE uid = ? ORDER BY updated_at DESC, token LIMIT ?)`).bind(uid, uid, MAX_TOKENS_PER_UID),
  ]);
  return { ok: true };
}

export async function unregisterPushToken(env: Env, uid: string, data: unknown) {
  const token = str((data as { token?: unknown } | null)?.token);
  if (!token) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'token is required.');
  await env.DB.prepare('DELETE FROM push_tokens WHERE token = ? AND uid = ?').bind(token, uid).run();
  return { ok: true };
}
