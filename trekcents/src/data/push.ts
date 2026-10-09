// Registers this phone's FCM token with the Worker so it can send "someone joined" pushes.
// Platform pieces are injected (./pushNative) so the flow is unit-testable.
import type { Call } from './expenseTransport';

export interface PushPlatform {
  ensureChannel(): Promise<void>;
  // Asks once if needed; false when the user declined.
  permitted(): Promise<boolean>;
  token(): Promise<string | null>;
  onTokenChange(cb: (token: string) => void): () => void;
}

// Returns a stop function. Failures are reported, never thrown: push is a bonus, not a requirement.
export function startPushRegistration(call: Call, platform: PushPlatform, report: (e: unknown) => void): () => void {
  let stopped = false;
  let last: string | null = null;
  const register = async (token: string) => {
    if (stopped || token === last) return;
    await call('v2RegisterPushToken', { token });
    last = token;
  };
  const guarded = (token: string) => void register(token).catch(report);
  let unsubscribe = () => {};
  (async () => {
    await platform.ensureChannel();
    if (stopped || !(await platform.permitted())) return;
    unsubscribe = platform.onTokenChange(guarded);
    const t = await platform.token();
    if (t) await register(t);
  })().catch(report);
  return () => { stopped = true; unsubscribe(); };
}
