// Registers this phone's FCM token with the Worker so it can send "someone joined" pushes.
// Platform pieces are injected (./pushNative) so the flow is unit-testable.
import type { Call } from './expenseTransport';

export interface PushPlatform {
  ensureChannel(): Promise<void>;
  // ask=true may prompt (once, if the OS still allows it); ask=false only reports the current state.
  permitted(ask: boolean): Promise<boolean>;
  token(): Promise<string | null>;
  onTokenChange(cb: (token: string) => void): () => void;
}

export type PushRegistration = (() => void) & { retry(): void };

// Returns a stop function (with retry(), for re-checking permission the user may have enabled in settings).
// Failures are reported, never thrown: push is a bonus, not a requirement.
export function startPushRegistration(call: Call, platform: PushPlatform, report: (e: unknown) => void): PushRegistration {
  let stopped = false;
  let last: string | null = null;
  let pending: string | null = null;
  let asked = false;
  let running = false;
  const register = async (token: string) => {
    if (stopped || token === last || token === pending) return;
    pending = token;
    try {
      await call('v2RegisterPushToken', { token });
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
