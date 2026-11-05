import { sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { rateLimit } from '../ratelimit';
import { CODE_TTL_MS, MAX_ATTEMPTS, normalizeEmail, senderFor, sixDigits } from './email';
import { hmacWithSecret } from './session';

const HOUR = 3_600_000;

/*
 * Identity isolation 2.3: a signed-in account (a phone's device credential or session, or a web cookie) adds email sign-in,
 * so the same address then signs in to this account on any phone and on the web. The code is stored under a key bound to
 * the account and the purpose, so a sign-in code can't complete an enrollment and one account's code can't enroll another.
 * An address that already signs in to a different account is refused with both accounts unchanged; text never merges.
 */
const enrollKey = (uid: string, email: string) => sha256Hex(`enroll:${uid}:${email}`);

async function hasEmailLogin(env: Env, uid: string): Promise<boolean> {
  return !!(await env.DB.prepare("SELECT 1 FROM web_identities WHERE uid = ? AND provider = 'email' AND disabled_at IS NULL").bind(uid).first());
}

/** v2GetSignInMethods: how this account can sign in on another phone or the web. The phone shows it in Settings and warns
 *  before leaving an account that has none. Only the email address is returned; other providers are named, not identified. */
export async function getSignInMethods(env: Env, uid: string): Promise<{ email: string | null; providers: string[] }> {
  const { results } = await env.DB.prepare('SELECT provider, normalized_email FROM web_identities WHERE uid = ? AND disabled_at IS NULL ORDER BY provider')
    .bind(uid).all<{ provider: string; normalized_email: string | null }>();
  return { email: results.find((r) => r.provider === 'email')?.normalized_email ?? null, providers: results.map((r) => r.provider) };
}

/** Identity isolation 2.6: new cloud use (create a group, join one) needs a sign-in method while REQUIRE_SIGN_IN is on.
 *  A device-only account keeps its existing groups with no deadline; callers check this only for a new membership. */
export async function requireSignInMethod(env: Env, uid: string): Promise<void> {
  if (env.REQUIRE_SIGN_IN?.trim() !== 'on') return;
  if (await env.DB.prepare('SELECT 1 FROM web_identities WHERE uid = ? AND disabled_at IS NULL').bind(uid).first()) return;
  throw commandError('failed-precondition', 'SIGN_IN_REQUIRED', 'Add email sign-in to this account before creating or joining a group.');
}

/** Identity isolation 2.7: the 8-digit recovery and phone-to-web link codes are only for accounts without email sign-in. An
 *  account that has it signs in with that address on the new phone or the web instead, which leaves its other phones signed
 *  in and changes no membership (I6). Once REQUIRE_SIGN_IN is on the codes are retired: an account adds email sign-in first. */
export async function refuseRetiredCodes(env: Env, uid: string): Promise<void> {
  if (env.REQUIRE_SIGN_IN?.trim() !== 'on' && !(await hasEmailLogin(env, uid))) return;
  throw commandError('failed-precondition', 'USE_EMAIL_SIGN_IN', 'Sign in with email instead of using a code.');
}

const alreadyEnrolled = () => commandError('failed-precondition', 'EMAIL_ALREADY_ENROLLED', 'This account already signs in with an email address.');

/** v2StartEmailEnroll { email }. Same response whether or not the address is in use elsewhere; that is only told at verify. */
export async function startEmailEnroll(env: Env, uid: string, data: unknown, now: number, ip: string): Promise<{ sent: true }> {
  const sender = senderFor(env);
  if (!sender) throw commandError('failed-precondition', 'NOT_CONFIGURED', 'Email sign-in is not available.');
  const email = normalizeEmail((data as { email?: unknown } | null)?.email);
  if (await hasEmailLogin(env, uid)) throw alreadyEnrolled();
  await rateLimit(env.DB, `email-start-ip:${ip}`, 20, HOUR, now);
  await rateLimit(env.DB, `email-enroll:${uid}`, 5, HOUR, now);
  await rateLimit(env.DB, `email-start:${await sha256Hex(email)}`, 5, HOUR, now);
  const key = await enrollKey(uid, email);
  const code = sixDigits(env);
  const codeHash = await hmacWithSecret(env, 'email-enroll', `${key}:${code}`);
  await env.DB.prepare(
    `INSERT INTO email_codes (email_hash, code_hash, attempts, expires_at, used_at) VALUES (?1, ?2, 0, ?3, NULL)
     ON CONFLICT (email_hash) DO UPDATE SET code_hash = ?2, attempts = 0, expires_at = ?3, used_at = NULL`,
  ).bind(key, codeHash, now + CODE_TTL_MS).run();
  try { await sender.sendCode(email, code); } catch {
    await env.DB.prepare('DELETE FROM email_codes WHERE email_hash = ? AND code_hash = ?').bind(key, codeHash).run();
    throw commandError('internal', 'NOT_CONFIGURED', 'We could not send the code. Try again shortly.');
  }
  return { sent: true };
}

// A bad code is a failed proof, not a failed sign-in: 401/AUTH_REQUIRED would make clients treat the session as expired.
const invalid = () => commandError('invalid-argument', 'EMAIL_CODE_INVALID', 'That code is not valid. Request a new one.');

/** v2VerifyEmailEnroll { email, code }: on success the address signs in to this account from now on. */
export async function verifyEmailEnroll(env: Env, uid: string, data: unknown, now: number, ip: string): Promise<{ email: string }> {
  const b = data as { email?: unknown; code?: unknown } | null;
  const email = normalizeEmail(b?.email);
  if (typeof b?.code !== 'string' || !/^\d{6}$/.test(b.code)) throw invalid();
  await rateLimit(env.DB, `email-verify-ip:${ip}`, 60, HOUR, now);
  const key = await enrollKey(uid, email);
  const row = await env.DB.prepare(
    'UPDATE email_codes SET attempts = attempts + 1 WHERE email_hash = ? AND used_at IS NULL AND expires_at > ? AND attempts < ? RETURNING code_hash',
  ).bind(key, now, MAX_ATTEMPTS).first<{ code_hash: string }>();
  if (!row) throw invalid();
  if (!timingSafeEqual(row.code_hash, await hmacWithSecret(env, 'email-enroll', `${key}:${b.code}`))) throw invalid();
  const used = await env.DB.prepare('UPDATE email_codes SET used_at = ? WHERE email_hash = ? AND code_hash = ? AND used_at IS NULL')
    .bind(now, key, row.code_hash).run();
  if (!used.meta.changes) throw invalid();
  // One statement: the (provider, subject) uniqueness picks one owner for the address under a race, and the NOT EXISTS
  // keeps one email method per account even if two different addresses are verified at once.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO web_identities (identity_id, provider, provider_subject, uid, normalized_email, email_verified, created_at, last_login_at)
     SELECT ?1, 'email', ?2, ?3, ?2, 1, ?4, ?4 WHERE NOT EXISTS (SELECT 1 FROM web_identities WHERE uid = ?3 AND provider = 'email')`,
  ).bind(crypto.randomUUID(), email, uid, now).run();
  const owner = await env.DB.prepare("SELECT uid FROM web_identities WHERE provider = 'email' AND provider_subject = ?").bind(email).first<{ uid: string }>();
  if (owner?.uid === uid) return { email };
  if (owner) throw commandError('already-exists', 'EMAIL_IN_USE', 'That email already signs in to a different account. Nothing was changed.');
  throw alreadyEnrolled();
}
