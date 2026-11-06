// APNs push (token-based auth, HTTP/2 provider API) from the Worker, for iOS device tokens. Workers' outbound fetch
// reaches APNs over HTTP/2 (spike 2026-11-05, docs/IOS_PUSH_PLAN.md). Best effort like FCM: never throws.
import { b64url } from './crypto';
import type { Env } from './env';
import { errorName, log } from './log';

const enc = new TextEncoder();
const DEFAULT_TOPIC = 'com.trekcents.app';
// Apple rejects provider tokens older than 60 minutes and throttles refreshes more often than every 20.
const JWT_TTL_MS = 50 * 60 * 1000;
// Matches FCM's DELIVERY_TTL in push.ts: a push queued longer than a day is dropped, not shown late.
const DELIVERY_TTL_S = 86_400;

export type ApnsEnv = 'sandbox' | 'production';
export interface ApnsConfig { keyP8: string; keyId: string; teamId: string; topic: string }
export interface ApnsRecipient { token: string; env: ApnsEnv }
export interface ApnsMessage { title: string; body: string; kind: string }

export function apnsConfig(env: Env): ApnsConfig | null {
  const keyP8 = env.APNS_KEY_P8?.trim(), keyId = env.APNS_KEY_ID?.trim(), teamId = env.APNS_TEAM_ID?.trim();
  if (!keyP8 || !keyId || !teamId) return null;
  return { keyP8, keyId, teamId, topic: env.APNS_TOPIC?.trim() || DEFAULT_TOPIC };
}

let cached: { jwt: string; keyId: string; exp: number } | null = null;
export const resetApnsJwt = () => { cached = null; };

async function providerToken(c: ApnsConfig, now: number): Promise<string> {
  if (cached && cached.keyId === c.keyId && cached.exp > now) return cached.jwt;
  const der = Uint8Array.from(atob(c.keyP8.replace(/-----[A-Z ]+-----|\s/g, '')), (ch) => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));
  const body = `${part({ alg: 'ES256', kid: c.keyId })}.${part({ iss: c.teamId, iat: Math.floor(now / 1000) })}`;
  // WebCrypto ECDSA signatures are raw r||s (IEEE P1363), which is what JWS ES256 expects.
  const sig = b64url(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body)));
  cached = { jwt: `${body}.${sig}`, keyId: c.keyId, exp: now + JWT_TTL_MS };
  return cached.jwt;
}

const host = (e: ApnsEnv) => (e === 'sandbox' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');
const other = (e: ApnsEnv): ApnsEnv => (e === 'sandbox' ? 'production' : 'sandbox');

type Outcome = 'ok' | 'auth' | 'dead' | 'wrong-env' | 'failed';

async function post(c: ApnsConfig, jwt: string, r: ApnsRecipient, payload: string, now: number): Promise<Outcome> {
  const res = await fetch(`${host(r.env)}/3/device/${r.token}`, {
    method: 'POST',
    headers: {
      authorization: `bearer ${jwt}`, 'apns-topic': c.topic, 'apns-push-type': 'alert', 'apns-priority': '10',
      'apns-expiration': String(Math.floor(now / 1000) + DELIVERY_TTL_S), 'content-type': 'application/json',
    },
    body: payload,
  });
  if (res.ok) return 'ok';
  const reason = ((await res.json().catch(() => null)) as { reason?: string } | null)?.reason ?? '';
  if (res.status === 410) return 'dead'; // Unregistered: app uninstalled or notifications turned off for good
  // A token minted for the other host (Xcode Run = sandbox, TestFlight/App Store = production) is BadDeviceToken here.
  if (res.status === 400 && reason === 'BadDeviceToken') return 'wrong-env';
  if (res.status === 400 && reason === 'DeviceTokenNotForTopic') return 'dead';
  if (res.status === 403 && (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken')) return 'auth';
  log('push-send-failed', { provider: 'apns', status: res.status, reason });
  return 'failed';
}

async function deliver(env: Env, c: ApnsConfig, jwt: string, r: ApnsRecipient, payload: string, now: number): Promise<'ok' | 'auth' | 'failed'> {
  const first = await post(c, jwt, r, payload, now);
  if (first === 'wrong-env') {
    const alt = other(r.env);
    const second = await post(c, jwt, { ...r, env: alt }, payload, now);
    if (second === 'ok') {
      await env.DB.prepare("UPDATE push_tokens SET apns_env = ? WHERE token = ? AND platform = 'apns'").bind(alt, r.token).run();
      return 'ok';
    }
    if (second !== 'wrong-env' && second !== 'dead') return second === 'auth' ? 'auth' : 'failed';
    // Bad on both hosts: not a usable token.
  } else if (first !== 'dead') return first;
  await env.DB.prepare('DELETE FROM push_tokens WHERE token = ?').bind(r.token).run();
  return 'ok';
}

const BATCH = 20;

async function sendBatch(env: Env, c: ApnsConfig, jwt: string, to: ApnsRecipient[], payload: (r: ApnsRecipient) => string, now: number) {
  const authFailed: ApnsRecipient[] = [];
  for (let i = 0; i < to.length; i += BATCH) {
    const chunk = to.slice(i, i + BATCH);
    const out = await Promise.allSettled(chunk.map((r) => deliver(env, c, jwt, r, payload(r), now)));
    out.forEach((o, j) => {
      if (o.status === 'fulfilled' && o.value === 'auth') authFailed.push(chunk[j]);
      else if (o.status === 'rejected') log('push-send-error', { provider: 'apns', name: errorName(o.reason) });
    });
  }
  return authFailed;
}

// `ref(r)` is the sealed per-account reference (or null). Dead tokens are deleted; a rejected provider token is
// re-signed once. Never throws.
export async function sendApns(env: Env, to: ApnsRecipient[], msg: ApnsMessage, ref: (r: ApnsRecipient) => string | null, now: number): Promise<void> {
  if (to.length === 0) return;
  const c = apnsConfig(env);
  if (!c) { log('push-apns-unconfigured', { count: to.length }); return; }
  // `kind`/`ref` go under `body`: for a remote notification expo-notifications' iOS content.data is userInfo["body"]
  // and nothing else (expo-notifications NotificationRecords.swift serializedNotificationData), so the app reads
  // content.data.kind/ref exactly as on Android.
  const payload = (r: ApnsRecipient) => {
    const x = ref(r);
    return JSON.stringify({ aps: { alert: { title: msg.title, body: msg.body } }, body: { kind: msg.kind, ...(x ? { ref: x } : {}) } });
  };
  try {
    const retry = await sendBatch(env, c, await providerToken(c, now), to, payload, now);
    if (retry.length > 0) {
      cached = null;
      const still = await sendBatch(env, c, await providerToken(c, now), retry, payload, now);
      if (still.length > 0) log('push-auth-failed', { provider: 'apns', count: still.length });
    }
  } catch (e) {
    cached = null;
    log('push-failed', { provider: 'apns', name: errorName(e) });
  }
}
