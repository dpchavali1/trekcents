// Push from the Worker: FCM (HTTP v1) for Android tokens, APNs (./apns) for iOS tokens. Best effort: a failed push
// never fails the request that caused it.
import { sendApns, type ApnsEnv } from './apns';
import { b64url, fromB64url } from './crypto';
import { environmentName, jwtSecrets, type Env } from './env';
import { commandError } from './errors';
import { errorName, log } from './log';
import { mutedUids } from './notificationPrefs';
import type { NotificationTopic } from '../../src/domain/notificationPrefs';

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

// What a lock screen shows. Generic (identity isolation, "Push and notification privacy"): no names, amounts,
// group titles or IDs, because a phone reset offline can still receive pushes meant for its previous account.
// One deliberate exception, chosen by the owner: a group rename (kind 'renamed', membership.ts renameGroup) names the
// old and new group title, only to tokens bound to a live member of that group. Every other push stays generic.
// `groupId` never leaves the server; each recipient gets it sealed in an opaque `ref` (see openPushRef).
// `topic` is the Settings > Notifications switch it falls under (src/domain/notificationPrefs.ts); recipients who
// turned it off are skipped. No topic: always sent.
export interface PushMessage { body: string; kind: string; groupId?: string; topic?: NotificationTopic }
export type PushProvider = 'fcm' | 'apns';
// `platform`/`apns_env` come from push_tokens (migration 0024); absent means an FCM token.
export interface Recipient { token: string; uid: string; platform?: PushProvider; apns_env?: ApnsEnv | null }

const REF_TTL_MS = 30 * 24 * 3600 * 1000;
// Queued deliveries outliving this are dropped by FCM rather than shown long after the fact.
const DELIVERY_TTL = '86400s';

// AES-GCM key for push references, derived from a JWT secret so no new secret is needed. The environment is bound
// in as associated data, so a staging reference opens nothing in production.
async function refKey(secret: string, usage: KeyUsage): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: enc.encode('monisplit push ref v1') },
    base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

interface Ref { u: string; g: string; x: number }

export async function sealRef(env: Env, uid: string, groupId: string, now: number): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(environmentName(env)) },
    await refKey(env.JWT_SECRET, 'encrypt'), enc.encode(JSON.stringify({ u: uid, g: groupId, x: now + REF_TTL_MS } satisfies Ref)));
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv); out.set(new Uint8Array(ct), iv.length);
  return b64url(out);
}

async function unsealRef(env: Env, ref: string): Promise<Ref | null> {
  let raw: Uint8Array;
  try { raw = fromB64url(ref); } catch { return null; }
  if (raw.length < 12 + 16) return null;
  for (const secret of jwtSecrets(env)) {
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: enc.encode(environmentName(env)) },
        await refKey(secret, 'decrypt'), raw.slice(12));
      return JSON.parse(new TextDecoder().decode(pt)) as Ref;
    } catch { /* next secret */ }
  }
  return null;
}

// Tapping a notification: which group to open, if any. A reference is a routing hint, never authority: it opens
// only for the account it was sealed for, while that account still has access. Anything else is quietly nothing,
// so a stale push for a previous account on this phone just opens the app.
export async function openPushRef(env: Env, uid: string, data: unknown, now: number) {
  const ref = (data as { ref?: unknown } | null)?.ref;
  if (typeof ref !== 'string' || ref.length === 0 || ref.length > 1024) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'ref is required.');
  const r = await unsealRef(env, ref);
  if (!r || r.u !== uid || !(r.x > now)) return { groupId: null };
  const live = await env.DB.prepare('SELECT 1 FROM access WHERE group_id = ? AND uid = ? AND revoked_at IS NULL').bind(r.g, uid).first();
  return { groupId: live ? r.g : null };
}

const BATCH = 20;
const MAX_TOKENS_PER_UID = 10;
// A token's updated_at moves each time the app starts and registers it, so this is "app not opened on that phone for
// 90 days". Pruned on every registration and by the daily cron (cleanup.ts), as the privacy policy promises.
export const STALE_MS = 90 * 24 * 3600 * 1000;

// Posts one message. Returns 'auth' when FCM rejected our bearer, so the caller can refresh it; dead tokens are deleted here.
async function sendOne(env: Env, sa: ServiceAccount, bearer: string, token: string, msg: PushMessage, ref: string | null): Promise<'ok' | 'auth' | 'failed'> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token, notification: { title: 'MoniSplit', body: msg.body }, data: { kind: msg.kind, ...(ref ? { ref } : {}) },
      android: { priority: 'HIGH', ttl: DELIVERY_TTL, notification: { channel_id: 'default' } } } }),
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
  log('push-send-failed', { status: res.status });
  return 'failed';
}

// Sends in bounded batches; returns the tokens whose send hit an auth error. One bad send never affects the others.
async function sendAll(env: Env, sa: ServiceAccount, bearer: string, to: Recipient[], msg: PushMessage, refs: Map<string, string>): Promise<Recipient[]> {
  const authFailed: Recipient[] = [];
  for (let i = 0; i < to.length; i += BATCH) {
    const chunk = to.slice(i, i + BATCH);
    const out = await Promise.allSettled(chunk.map((r) => sendOne(env, sa, bearer, r.token, msg, refs.get(r.uid) ?? null)));
    out.forEach((r, j) => {
      if (r.status === 'fulfilled' && r.value === 'auth') authFailed.push(chunk[j]);
      else if (r.status === 'rejected') log('push-send-error', { name: errorName(r.reason) });
    });
  }
  return authFailed;
}

// Sends every token through its provider; tokens a provider says are dead are deleted. Never throws.
export async function sendPush(env: Env, to: Recipient[], msg: PushMessage, now: number): Promise<void> {
  if (msg.topic && to.length > 0) {
    try {
      const muted = await mutedUids(env, [...new Set(to.map((r) => r.uid))], msg.topic);
      if (muted.size > 0) to = to.filter((r) => !muted.has(r.uid));
    } catch (e) {
      // A choice is a preference, not a privacy boundary: if it can't be read, send as the default (on) would.
      log('push-prefs-failed', { name: errorName(e) });
    }
  }
  if (to.length === 0) return;
  // One reference per recipient account: it opens only for that account.
  const refs = new Map<string, string>();
  try {
    if (msg.groupId) for (const uid of new Set(to.map((r) => r.uid))) refs.set(uid, await sealRef(env, uid, msg.groupId, now));
  } catch (e) {
    log('push-failed', { name: errorName(e) });
    return;
  }
  const apns = to.filter((r) => r.platform === 'apns');
  const fcm = to.filter((r) => r.platform !== 'apns');
  const uidOf = new Map(apns.map((r) => [r.token, r.uid]));
  await Promise.all([
    sendFcm(env, fcm, msg, refs, now),
    sendApns(env, apns.map((r) => ({ token: r.token, env: r.apns_env === 'sandbox' ? 'sandbox' : 'production' })),
      { title: 'MoniSplit', body: msg.body, kind: msg.kind }, (r) => refs.get(uidOf.get(r.token) ?? '') ?? null, now),
  ]);
}

// FCM tokens. An auth rejection drops the cached bearer and retries once. Never throws.
async function sendFcm(env: Env, to: Recipient[], msg: PushMessage, refs: Map<string, string>, now: number): Promise<void> {
  const sa = account(env);
  if (!sa && env.FCM_SERVICE_ACCOUNT && to.length > 0) log('push-config-invalid', {});
  if (!sa || to.length === 0) return;
  try {
    const retry = await sendAll(env, sa, await accessToken(sa, now), to, msg, refs);
    if (retry.length > 0) {
      cached = null;
      const still = await sendAll(env, sa, await accessToken(sa, now), retry, msg, refs);
      if (still.length > 0) log('push-auth-failed', { count: still.length });
    }
  } catch (e) {
    cached = null;
    log('push-failed', { name: errorName(e) });
  }
}

// Tokens of the group's other live members.
export async function memberTokens(env: Env, groupId: string, exceptUid: string): Promise<Recipient[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.token, t.uid, t.platform, t.apns_env FROM push_tokens t JOIN access a ON a.uid = t.uid
     WHERE a.group_id = ? AND a.revoked_at IS NULL AND a.uid != ?`).bind(groupId, exceptUid).all<Recipient>();
  return results;
}

// Tokens of these accounts, if they are still live members of the group.
export async function uidTokens(env: Env, groupId: string, uids: string[]): Promise<Recipient[]> {
  if (uids.length === 0) return [];
  const { results } = await env.DB.prepare(
    `SELECT t.token, t.uid, t.platform, t.apns_env FROM push_tokens t JOIN access a ON a.uid = t.uid
     WHERE a.group_id = ? AND a.revoked_at IS NULL AND a.uid IN (SELECT value FROM json_each(?))`)
    .bind(groupId, JSON.stringify(uids)).all<Recipient>();
  return results;
}

const str = (v: unknown) => (typeof v === 'string' && v.length >= 20 && v.length <= 4096 ? v : null);

const APNS_TOKEN = /^[0-9a-fA-F]{64,200}$/;

// { token, platform?: 'fcm' | 'apns', apnsEnv?: 'sandbox' | 'production' }. No platform is FCM, except a bare hex
// token: that is an APNs token from an iOS build that predates the field, taken as production (TestFlight/App
// Store); a sandbox one is corrected on its first send (apns.ts env retry). apnsEnv defaults the same way.
function pushTarget(data: unknown): { token: string; platform: PushProvider; apnsEnv: ApnsEnv | null } {
  const d = data as { token?: unknown; platform?: unknown; apnsEnv?: unknown } | null;
  const token = str(d?.token);
  if (!token) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'token is required.');
  if (d?.platform !== undefined && d.platform !== 'fcm' && d.platform !== 'apns') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'platform is invalid.');
  if (d?.apnsEnv !== undefined && d.apnsEnv !== null && d.apnsEnv !== 'sandbox' && d.apnsEnv !== 'production') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'apnsEnv is invalid.');
  const platform: PushProvider = d?.platform === 'apns' || (d?.platform === undefined && APNS_TOKEN.test(token)) ? 'apns' : 'fcm';
  if (platform === 'fcm') return { token, platform, apnsEnv: null };
  if (!APNS_TOKEN.test(token)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'token is invalid.');
  return { token, platform, apnsEnv: d?.apnsEnv === 'sandbox' ? 'sandbox' : 'production' };
}

export async function registerPushToken(env: Env, uid: string, data: unknown, now: number) {
  const { token, platform, apnsEnv } = pushTarget(data);
  // A token belongs to whoever registered it last (one phone, one signed-in identity).
  await env.DB.prepare(
    `INSERT INTO push_tokens (token, uid, updated_at, platform, apns_env) VALUES (?, ?, ?, ?, ?) ON CONFLICT (token) DO UPDATE SET
       uid = excluded.uid, updated_at = excluded.updated_at, platform = excluded.platform, apns_env = excluded.apns_env`)
    .bind(token, uid, now, platform, apnsEnv).run();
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

// POST /v1/push/release, no credential: a phone that reset or switched accounts (possibly offline at the time) frees
// the binding it recorded for its previous account. Naming both the token and that account is required, and a token
// another account has registered since is left alone, so a late release never steals a newer binding.
export async function releasePushToken(env: Env, data: unknown) {
  const d = data as { token?: unknown; uid?: unknown } | null;
  const token = str(d?.token);
  const uid = typeof d?.uid === 'string' && d.uid.length > 0 && d.uid.length <= 128 ? d.uid : null;
  if (!token || !uid) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'token and uid are required.');
  await env.DB.prepare('DELETE FROM push_tokens WHERE token = ? AND uid = ?').bind(token, uid).run();
  return { ok: true };
}
