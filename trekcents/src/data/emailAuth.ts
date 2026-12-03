// Identity isolation 2.4: sign in with an email code (a new phone, or after a reset), and add email sign-in to the
// account this phone already has. The address signs in to the same account here and on the web; text never merges.
import type { Call } from './expenseTransport';
import { beginSwitch, finishSwitch, type SwitchDeps } from './wipe';

export interface EmailSignInClient {
  start(email: string, turnstileToken?: string | null): Promise<void>;
  // Stages the account's new session and returns its uid; finishSwitch commits it.
  verify(email: string, code: string): Promise<string>;
}

export interface SignInMethods { email: string | null; providers: string[] }

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const looksLikeEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

export async function getSignInMethods(call: Call): Promise<SignInMethods> {
  return (await call('v2GetSignInMethods', {})) as SignInMethods;
}

export async function startEmailEnroll(call: Call, email: string): Promise<void> {
  await call('v2StartEmailEnroll', { email: normalizeEmail(email) });
}

// On success the address signs in to this phone's account from now on. Nothing local changes.
export async function verifyEmailEnroll(call: Call, email: string, code: string): Promise<string> {
  return ((await call('v2VerifyEmailEnroll', { email: normalizeEmail(email), code })) as { email: string }).email;
}

// Signing in to another account loses this phone's way back to the current one unless it can sign in some other way.
export function leavesAccountUnreachable(currentUid: string | null, hasGroups: boolean, methods: SignInMethods | null, email: string): boolean {
  if (!currentUid || !hasGroups) return false;
  if (!methods) return true; // couldn't check: assume the worst
  if (methods.email && methods.email === normalizeEmail(email)) return false; // the same account
  return methods.providers.length === 0;
}

// Journaled like recovery: the intent is recorded before the code is checked, so if the app dies after the server
// answers, the next launch finishes the switch before showing anything. Local data is wiped only when it belongs to a
// different account (./wipe). Returns the signed-in account; throws when nothing changed.
export async function signInWithEmail(
  deps: SwitchDeps, client: EmailSignInClient, email: string, code: string, from: string | null,
): Promise<string> {
  await beginSwitch(deps.db, 'signin', from);
  let failure: unknown = null;
  try { await client.verify(normalizeEmail(email), code); } catch (e) { failure = e; }
  // Commits the new session if it arrived (even if the call failed after that); otherwise keeps everything.
  const done = await finishSwitch(deps);
  if (!done.switched || !done.uid) throw failure ?? new Error('Sign-in did not complete.');
  return done.uid;
}
