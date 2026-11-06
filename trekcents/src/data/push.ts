// Registers this phone's push token (FCM on Android, APNs on iOS) with the Worker so it can send group pushes.
// Platform pieces are injected (./pushNative) so the flow is unit-testable.
import type { Call } from './expenseTransport';
import type { SqlDb } from './sql';

// `platform` tells the Worker which provider delivers the token; `apnsEnv` which APNs host (Xcode Run builds are
// sandbox, TestFlight/App Store production). Both are omitted only by fakes and pre-iOS-push builds.
export interface PushToken { token: string; platform?: 'fcm' | 'apns'; apnsEnv?: 'sandbox' | 'production' }

export interface PushPlatform {
  ensureChannel(): Promise<void>;
  // ask=true may prompt (once, if the OS still allows it); ask=false only reports the current state.
  permitted(ask: boolean): Promise<boolean>;
  token(): Promise<PushToken | null>;
  onTokenChange(cb: (token: PushToken) => void): () => void;
}

export type PushRegistration = (() => void) & { retry(): void };

// Returns a stop function (with retry(), for re-checking permission the user may have enabled in settings).
// Failures are reported, never thrown: push is a bonus, not a requirement.
// `remember` runs before each registration is sent, so a crash right after the server accepts it still leaves a record.
export function startPushRegistration(call: Call, platform: PushPlatform, report: (e: unknown) => void, remember?: (token: string) => Promise<void>): PushRegistration {
  let stopped = false;
  let last: string | null = null;
  let pending: string | null = null;
  let asked = false;
  let running = false;
  const register = async (t: PushToken) => {
    const { token } = t;
    if (stopped || token === last || token === pending) return;
    pending = token;
    try {
      await remember?.(token);
      await call('v2RegisterPushToken', { token, ...(t.platform ? { platform: t.platform } : {}), ...(t.apnsEnv ? { apnsEnv: t.apnsEnv } : {}) });
      last = token;
    } finally {
      pending = null;
    }
  };
  // Subscribed up front so a rotated token is never missed; a token only arrives once permission allows it.
  const unsubscribe = platform.onTokenChange((t) => void register(t).catch(report));
  const attempt = async () => {
    if (running || stopped || last) return;
    running = true;
    try {
      await platform.ensureChannel();
      const ok = await platform.permitted(!asked);
      asked = true;
      if (stopped || !ok) return;
      const t = await platform.token();
      if (t) await register(t);
    } finally {
      running = false;
    }
  };
  const run = () => void attempt().catch(report);
  run();
  return Object.assign(() => {
    stopped = true;
    unsubscribe();
    // Release this phone from the current identity; a newer registration for another uid is untouched (the delete is uid-scoped).
    if (last) void call('v2UnregisterPushToken', { token: last }).catch(() => undefined);
  }, { retry: run });
}

// The token this phone last registered and for which account (identity isolation item 10), kept in the never-wiped
// `profile` table. A reset or switch can't unregister through the old account once its credential is gone, and the
// phone may be offline then; so whenever the signed-in account (or nobody) differs, the old binding is released with
// the unauthenticated POST /v1/push/release, which only deletes it if that account still holds the token.
export interface PushBinding { token: string; uid: string }
const KEY = 'push';

export async function rememberPushBinding(db: SqlDb, b: PushBinding): Promise<void> {
  await db.runAsync('INSERT INTO profile (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [KEY, JSON.stringify(b)]);
}

// Throws when the release fails; the record stays for the next try.
export async function releaseStalePushBinding(db: SqlDb, currentUid: string | null, release: (b: PushBinding) => Promise<void>): Promise<void> {
  const raw = (await db.getFirstAsync<{ value: string }>('SELECT value FROM profile WHERE key = ?', [KEY]))?.value;
  if (!raw) return;
  const b = JSON.parse(raw) as PushBinding;
  if (b.uid === currentUid) return;
  await release(b);
  // Only this record: a registration for the new account may have replaced it meanwhile.
  await db.runAsync('DELETE FROM profile WHERE key = ? AND value = ?', [KEY, raw]);
}
