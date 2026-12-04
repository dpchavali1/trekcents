// Cloudflare Worker wiring for V2 (docs/CLOUDFLARE_PLAN.md section 3). The base URL is
// EXPO_PUBLIC_API_URL. Dev builds default to a local `wrangler dev` (Android emulator:
// http://10.0.2.2:8787); release builds with no URL get NOT_CONFIGURED, never a guessed server.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { KillSwitchDeps } from '../config/killSwitch';
import type { Call } from './expenseTransport';
import type { PollApi } from './poller';
import type { PushBinding } from './push';
import type { SessionDeps } from './session';
import type { Credentials } from './wipe';
import type { EmailSignInClient } from './emailAuth';
import { environmentOf, storageNames } from './environment';

const DEV_URL = 'http://127.0.0.1:8787';
const TIMEOUT_MS = 20_000;
const EXPIRY_SLACK_MS = 60_000;
// After the refresh route answers RATE_LIMITED, no refresh is sent for this long (doubling per repeat, capped), so a
// client can never keep a shared limiter saturated (docs/REFRESH_LOOP_PROGRESS.md).
export const REFRESH_BUSY_MS = 60_000;
export const REFRESH_BUSY_MAX_MS = 15 * 60_000;

export interface Cloud { baseUrl: string }

export function apiBaseUrl(): string | null {
  const v = process.env.EXPO_PUBLIC_API_URL?.trim() || (__DEV__ ? DEV_URL : '');
  return v ? v.replace(/\/+$/, '') : null;
}

// This build's database and key names: a staging build never reads production's login or data (./environment).
export const appStorage = storageNames(environmentOf(apiBaseUrl()));

let cloud: Cloud | null | undefined;
export function getCloud(): Cloud | null {
  if (cloud !== undefined) return cloud;
  const baseUrl = apiBaseUrl();
  return (cloud = baseUrl ? { baseUrl } : null);
}

// The stored login credential: an older install's device secret, or a native session from email sign-in (identity
// isolation 2.4) whose refresh secret rotates on every refresh. Both live in the same secure-store slots.
interface DeviceIdentity { uid: string; deviceSecret: string }
type Identity = DeviceIdentity | { uid: string; sessionId: string; refreshToken: string };
interface Session { token: string; expiresAt: number }
interface NativeSession { uid: string; sessionId: string; refreshToken: string; accessToken: string; expiresAt: number }

// Errors have the shape the Firebase SDK produced, so session.ts / failureOf keep working.
export interface CloudError extends Error { code: string; details?: Record<string, unknown> }
function cloudError(code: string, message: string, details?: Record<string, unknown>): CloudError {
  return Object.assign(new Error(message), { code, details });
}

// Where the device identity lives; a parameter so tests can run two "phones" in one process.
export interface IdentityStore { get(): Promise<string | null>; set(value: string): Promise<void>; clear(): Promise<void> }

// deviceSecret is a long-lived login credential, so it lives in the iOS Keychain / Android Keystore.
// Installs from before this change kept it in AsyncStorage: move it across on first read.
export function secureIdentityStoreAt(key: string): IdentityStore {
  return {
    async get() {
      const v = await SecureStore.getItemAsync(key);
      if (v) return v;
      const legacy = await AsyncStorage.getItem(key);
      if (!legacy) return null;
      await SecureStore.setItemAsync(key, legacy);
      await AsyncStorage.removeItem(key);
      return legacy;
    },
    set: (v) => SecureStore.setItemAsync(key, v),
    async clear() {
      await SecureStore.deleteItemAsync(key);
      await AsyncStorage.removeItem(key);
    },
  };
}

export const secureIdentityStore = secureIdentityStoreAt(appStorage.identityKey);
// A recovered account's credential waits here until the identity switch (./wipe) has removed the old data.
export const secureStagedIdentityStore = secureIdentityStoreAt(appStorage.stagedIdentityKey);

async function readIdentity(store: IdentityStore): Promise<Identity | null> {
  const raw = await store.get();
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { uid?: unknown; deviceSecret?: unknown; sessionId?: unknown; refreshToken?: unknown };
    if (typeof v.uid !== 'string') return null;
    if (typeof v.deviceSecret === 'string') return { uid: v.uid, deviceSecret: v.deviceSecret };
    if (typeof v.sessionId === 'string' && typeof v.refreshToken === 'string') return { uid: v.uid, sessionId: v.sessionId, refreshToken: v.refreshToken };
    return null;
  } catch {
    return null;
  }
}

async function send(baseUrl: string, path: string, init: RequestInit): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  // fetch resolves on headers, so the timer must also cover the body: a stalled body would otherwise hold a refresh,
  // an outbox op and anything single-flighted or withSyncPaused behind it forever. The body read is raced against the
  // abort too, since not every fetch implementation fails res.json() when the signal fires mid-body.
  const aborted = new Promise<never>((_, reject) => ctl.signal.addEventListener('abort', () => reject(cloudError('timeout', 'Request timed out.'))));
  aborted.catch(() => {}); // only observed while a race is pending
  try {
    let res: Response;
    try {
      res = await fetch(baseUrl + path, { ...init, signal: ctl.signal });
    } catch (e) {
      throw cloudError(ctl.signal.aborted ? 'timeout' : 'network-error', e instanceof Error ? e.message : 'Network request failed');
    }
    let body: { data?: unknown; error?: { status?: string; message?: string; details?: Record<string, unknown> } } | null = null;
    try {
      body = await Promise.race([res.json(), aborted]);
    } catch {
      if (ctl.signal.aborted) throw cloudError('timeout', 'Request timed out.');
      // non-JSON (proxy error page): fall through to the status mapping below
    }
    if (res.ok) return body?.data;
    const status = body?.error?.status;
    const code = status ?? (res.status >= 500 ? 'unavailable' : res.status === 401 ? 'unauthenticated' : 'internal');
    throw cloudError(code, body?.error?.message ?? `HTTP ${res.status}`, body?.error?.details);
  } finally {
    clearTimeout(timer);
  }
}

export function createClient(baseUrl: string, store: IdentityStore = secureIdentityStore, staged: IdentityStore = secureStagedIdentityStore) {
  let session: Session | null = null;
  let pending: Promise<Session> | null = null;
  let generation = 0;
  let resetting = false;
  // The generation whose stored credential the server refused (revoked or expired session, retired device). Retrying it
  // can't succeed, so nothing is sent until the identity changes (commitStaged, forget) or a new one is registered.
  let deniedGen = -1;
  // Refresh rate-limited: fail fast until busyUntil instead of sending another refresh.
  let busyUntil = 0, busyMs = 0;
  const current = (g: number) => {
    if (resetting || g !== generation) throw cloudError('cancelled', 'Identity was reset.');
  };
  const signInRequired = () => cloudError('unauthenticated', 'Sign-in required.', { code: 'AUTH_REQUIRED' });
  // 'unavailable' so pollers stay quiet and the outbox retries it like a connection problem; SERVICE_BUSY picks neutral
  // copy, since the person didn't do anything too often.
  const busy = () => cloudError('unavailable', "Can't reach the server right now.", { code: 'SERVICE_BUSY' });

  // Records what a failed refresh means for the next ones; returns the error to throw.
  const refreshFailed = (e: unknown, g: number): unknown => {
    const err = e as CloudError;
    if (g !== generation) return e;
    if (err.code === 'unauthenticated') { deniedGen = g; session = null; return e; }
    if (err.details?.code === 'RATE_LIMITED') {
      busyMs = Math.min(busyMs ? busyMs * 2 : REFRESH_BUSY_MS, REFRESH_BUSY_MAX_MS);
      busyUntil = Date.now() + busyMs;
      return busy();
    }
    return e;
  };

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    send(baseUrl, path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  const keep = (r: { accessToken: string; expiresAt: number }): Session => (session = { token: r.accessToken, expiresAt: r.expiresAt });

  // One refresh at a time; the poller and the outbox both hit this at once after expiry.
  async function ensureSession(force: boolean): Promise<Session> {
    const g = generation;
    current(g);
    if (!force && session && session.expiresAt - EXPIRY_SLACK_MS > Date.now()) return session;
    if (deniedGen === g) throw signInRequired();
    if (busyUntil > Date.now()) throw busy();
    pending ??= (async () => {
      const id = await readIdentity(store);
      current(g);
      if (!id) throw signInRequired();
      const refresh = async <T>(path: string, body: unknown): Promise<T> => {
        try {
          const r = (await post(path, body)) as T;
          busyMs = 0;
          return r;
        } catch (e) { throw refreshFailed(e, g); }
      };
      if ('deviceSecret' in id) {
        const response = await refresh<{ accessToken: string; expiresAt: number }>('/v1/auth/refresh', id);
        current(g);
        return keep(response);
      }
      // The server has already rotated the refresh secret: save the new one before anything else, since presenting the
      // old one again signs the session out. Not after a reset or switch, whose credential must not be overwritten.
      const r = await refresh<NativeSession>('/v1/auth/session/refresh', { sessionId: id.sessionId, refreshToken: id.refreshToken });
      current(g);
      await store.set(JSON.stringify({ uid: r.uid, sessionId: r.sessionId, refreshToken: r.refreshToken }));
      current(g);
      return keep(r);
    })().finally(() => { pending = null; });
    return pending;
  }

  async function authed(path: string, init: RequestInit): Promise<unknown> {
    const g = generation;
    // Checked again once the answer is in: a request sent as one account never hands its result (or its 401) to the next.
    const go = async (s: Session) => {
      current(g);
      const r = await send(baseUrl, path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${s.token}` } });
      current(g);
      return r;
    };
    // A refused refresh is final: only the endpoint's own 401 earns one forced refresh.
    const s = await ensureSession(false);
    try {
      return await go(s);
    } catch (e) {
      if ((e as CloudError).code !== 'unauthenticated') throw e;
      current(g); // a stale 401 from before a switch must not spend the new account's refresh
      return go(await ensureSession(true)); // token rejected (clock skew, rotated secret): refresh once
    }
  }

  let registering: Promise<string> | null = null;
  const register = () => {
    const g = generation;
    if (resetting) return Promise.reject(cloudError('cancelled', 'Identity was reset.'));
    return (registering ??= (async () => {
      const r = (await post('/v1/auth/register', {})) as DeviceIdentity & { accessToken: string; expiresAt: number };
      current(g);
      await store.set(JSON.stringify({ uid: r.uid, deviceSecret: r.deviceSecret }));
      current(g);
      deniedGen = -1; busyUntil = 0; busyMs = 0;
      keep(r);
      return r.uid;
    })().finally(() => { registering = null; }));
  };

  // Account recovery: sign in as the account behind a recovery code. A phone with no identity gets a throwaway one first
  // (the call needs a caller); the server refuses (IDENTITY_IN_USE) if that identity holds any group or history, otherwise
  // retires it and hands back the account's uid with a new device secret. That goes to the staged slot, not the live
  // one: only finishSwitch (./wipe) commits it, once the old data is gone, so a crash in between never pairs them.
  async function recover(code: string): Promise<string> {
    const g = generation;
    current(g);
    if (!(await readIdentity(store))) await register();
    const r = (await authed('/v1/call/v2RecoverAccount', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }),
    })) as DeviceIdentity & { accessToken: string; expiresAt: number };
    current(g);
    session = null; // the throwaway's token is retired; nothing runs as the new account before the commit
    await staged.set(JSON.stringify({ uid: r.uid, deviceSecret: r.deviceSecret }));
    return r.uid;
  }

  // Email sign-in (2.4): the same codes and account as the web. Like recovery, the new session goes to the staged slot and
  // only finishSwitch (./wipe) commits it, so the caller journals the switch before verifying.
  const emailSignIn = {
    start: async (email: string, turnstileToken?: string | null): Promise<void> => { await post('/v1/auth/email/start', turnstileToken ? { email, turnstileToken } : { email }); },
    async verify(email: string, code: string): Promise<string> {
      const g = generation;
      current(g);
      await staged.clear(); // never let an earlier, abandoned credential be committed in this one's place
      const r = (await post('/v1/auth/email/verify', { email, code })) as NativeSession;
      current(g);
      await staged.set(JSON.stringify({ uid: r.uid, sessionId: r.sessionId, refreshToken: r.refreshToken }));
      return r.uid;
    },
  };

  // The staged credential becomes the live one. Repeatable: a crash between the two writes leaves both equal.
  async function commitStaged(): Promise<void> {
    const raw = await staged.get();
    if (!raw) return;
    generation++; session = null; busyUntil = 0; busyMs = 0;
    await store.set(raw);
    await staged.clear();
  }

  // Forget this phone's cloud identity: stored credentials and cached token. Cloud groups are not touched.
  async function forget(): Promise<void> {
    resetting = true; generation++; session = null; busyUntil = 0; busyMs = 0;
    try {
      // A secure-store write already started cannot be cancelled; clear only after it settles.
      await Promise.allSettled([pending, registering]);
      await store.clear();
      await staged.clear();
    } finally { session = null; resetting = false; }
  }

  // Ends this phone's native session on the server, so a copied access or refresh credential stops working. Call it before
  // forget(): the logout route needs a live token naming the session. A device-secret identity has no session to end, and
  // a session the server already refuses is already over. Anything else (offline, server down) throws: the caller keeps
  // the credential rather than discarding one that is still valid server-side.
  async function revokeSession(): Promise<void> {
    const id = await readIdentity(store);
    if (!id || !('sessionId' in id)) return;
    let token: string;
    try { token = (await ensureSession(false)).token; } catch (e) {
      if ((e as CloudError).code === 'unauthenticated') return;
      throw e;
    }
    await send(baseUrl, '/v1/auth/session/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    session = null;
  }

  const credentials: Credentials = {
    currentUid: async () => (await readIdentity(store))?.uid ?? null,
    stagedUid: async () => (await readIdentity(staged))?.uid ?? null,
    commitStaged,
    forget,
  };

  return {
    forget,
    recover,
    emailSignIn,
    credentials,
    revokeSession,
    call: ((name, data, expectedAccount) => authed(`/v1/call/${name}`, {
      method: 'POST', body: JSON.stringify(data ?? {}),
      headers: { 'Content-Type': 'application/json', ...(expectedAccount ? { 'X-Expected-Account': expectedAccount } : {}) },
    })) as Call,
    poll: { get: (path) => authed(path, { method: 'GET' }) } as PollApi,
    // For the photo viewer's image request, which can't go through authed(); never registers.
    authHeaders: async (): Promise<Record<string, string>> => ({ Authorization: `Bearer ${(await ensureSession(false)).token}` }),
    session: {
      // Reads the persisted identity; a premature null would mint a new uid and orphan the old one's access.
      currentUid: async () => (await readIdentity(store))?.uid ?? null,
      signInAnonymously: register,
    } as SessionDeps,
  };
}

let client: ReturnType<typeof createClient> | undefined;
function getClient() {
  const c = getCloud();
  return c ? (client ??= createClient(c.baseUrl)) : null;
}

// Stages the recovered account's credential; finishSwitch (./wipe) commits it.
export const recoverCloudAccount = (code: string): Promise<string> | null => getClient()?.recover(code) ?? null;
// Sends and checks email sign-in codes; verify stages the session for finishSwitch (./emailAuth).
export const cloudEmailSignIn = (): EmailSignInClient | null => getClient()?.emailSignIn ?? null;
// forget() deletes the stored identity. Any cloud group this phone belonged to becomes unreachable from it.
export const cloudCredentials = (): Credentials | null => getClient()?.credentials ?? null;
// Ends the native session server-side before Sign out discards it; throws when the server could not be reached.
export const cloudRevokeSession = (): (() => Promise<void>) | null => getClient()?.revokeSession ?? null;
export const cloudSessionDeps = (): SessionDeps | null => getClient()?.session ?? null;
// Transport for the sync worker (./expenseTransport): never registers, only runs for a stored identity.
export const cloudCall = (): Call | null => getClient()?.call ?? null;
export const cloudPollApi = (): PollApi | null => getClient()?.poll ?? null;
export const cloudAuthHeaders = (): (() => Promise<Record<string, string>>) | null => getClient()?.authHeaders ?? null;
// No credential (./push releaseStalePushBinding): frees the push binding a previous account left on this phone.
export function cloudReleasePush(): ((b: PushBinding) => Promise<void>) | null {
  const c = getCloud();
  if (!c) return null;
  return async (b) => {
    await send(c.baseUrl, '/v1/push/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
  };
}

// Remote kill switch (GET /v1/config, no account needed). Cached in AsyncStorage, not SQLite, so signing out or
// deleting local data does not drop a switch-off before the next fetch.
export const nativeKillSwitch: KillSwitchDeps = {
  read: () => AsyncStorage.getItem(appStorage.killListKey),
  write: (v) => AsyncStorage.setItem(appStorage.killListKey, v),
  fetchConfig: async () => {
    const cloud = getCloud();
    if (!cloud) throw cloudError('not-configured', 'No server configured');
    return send(cloud.baseUrl, '/v1/config', { method: 'GET' });
  },
};
