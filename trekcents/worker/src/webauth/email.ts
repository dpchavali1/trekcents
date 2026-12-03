import { sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { log } from '../log';
import { rateLimit } from '../ratelimit';
import { requireHuman } from '../turnstile';
import { mockAuthEnabled } from './mock';
import { upsertIdentity } from './identity';
import { createSession, hmacWithSecret } from './session';

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Wrong guesses per address per day before it is locked for the rest of that day (three codes' worth of guesses). */
export const MAX_FAILED_PER_DAY = 15;

export interface EmailSender { sendCode(to: string, code: string): Promise<void> }

/** Dev/test sender: keeps codes in memory and prints nothing. Only reachable when mockAuthEnabled (mock.ts). */
export const outbox: { to: string; code: string }[] = [];
export const consoleSender: EmailSender = {
  async sendCode(to, code) { outbox.push({ to, code }); },
};

const DEFAULT_FROM = 'MoniSplit <no-reply@monisplit.com>';

/** Resend HTTP API sender. Errors are generic on purpose: no key, address or code ever reaches a message or log. */
export function resendSender(env: Env): EmailSender {
  return {
    async sendCode(to, code) {
      const mins = CODE_TTL_MS / 60_000;
      let res: Response;
      try {
        res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: env.EMAIL_FROM || DEFAULT_FROM,
            to: [to],
            subject: 'Your MoniSplit sign-in code',
            text: `Your MoniSplit sign-in code is ${code}. It expires in ${mins} minutes. If you did not request it, ignore this email.`,
            html: `<p>Your MoniSplit sign-in code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:4px">${code}</p><p>It expires in ${mins} minutes. If you did not request it, ignore this email.</p>`,
          }),
        });
      } catch { throw new Error('email delivery failed'); }
      if (!res.ok) throw new Error('email delivery failed');
    },
  };
}

/** Mock mode -> in-memory outbox; otherwise Resend when RESEND_API_KEY is set; otherwise no email sign-in. */
export function senderFor(env: Env): EmailSender | null {
  if (mockAuthEnabled(env)) return consoleSender;
  return env.RESEND_API_KEY ? resendSender(env) : null;
}

export function normalizeEmail(raw: unknown): string {
  const e = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (e.length < 3 || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter a valid email address.');
  return e;
}

/** In allowlisted mock mode the code is fixed so browser e2e tests can sign in without reading the in-memory outbox. */
export const MOCK_CODE = '424242';
export function sixDigits(env?: Env): string {
  if (env && mockAuthEnabled(env)) return MOCK_CODE;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= 4_294_000_000); // 4,294,000,000 = 1,000,000 × 4,294: no modulo bias
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

/**
 * The fixed App Review code, only for REVIEW_LOGIN_EMAIL and only when both secrets are set and the code is 6 digits;
 * otherwise null and the address gets a random code like everyone else.
 */
export function reviewCode(env: Env, email: string): string | null {
  const reviewEmail = env.REVIEW_LOGIN_EMAIL?.trim().toLowerCase();
  const code = env.REVIEW_LOGIN_CODE?.trim();
  return reviewEmail && email === reviewEmail && code && /^\d{6}$/.test(code) ? code : null;
}

// All addresses get the same response when delivery is configured. Without a sender,
// reject every address before creating a code that nobody can receive.
export async function startEmail(env: Env, body: unknown, ip: string, now: number): Promise<{ sent: true }> {
  const sender = senderFor(env);
  if (!sender) throw commandError('failed-precondition', 'NOT_CONFIGURED', 'Email sign-in is not available.');
  const email = normalizeEmail((body as { email?: unknown } | null)?.email);
  await requireHuman(env, (body as { turnstileToken?: unknown } | null)?.turnstileToken, ip);
  const emailHash = await sha256Hex(email);
  await rateLimit(env.DB, `email-start-ip:${ip}`, 20, HOUR, now);
  await rateLimit(env.DB, `email-start:${emailHash}`, 5, HOUR, now);
  const code = reviewCode(env, email) ?? sixDigits(env);
  const codeHash = await hmacWithSecret(env, 'email-code', `${emailHash}:${code}`);
  await env.DB.prepare(
    `INSERT INTO email_codes (email_hash, code_hash, attempts, expires_at, used_at) VALUES (?1, ?2, 0, ?3, NULL)
     ON CONFLICT (email_hash) DO UPDATE SET code_hash = ?2, attempts = 0, expires_at = ?3, used_at = NULL`,
  ).bind(emailHash, codeHash, now + CODE_TTL_MS).run();
  try { await sender.sendCode(email, code); } catch {
    // Don't leave a usable code the person never received; same generic failure whatever the address. Only this request's
    // code is removed: an overlapping request may have replaced it with one that was delivered.
    await env.DB.prepare('DELETE FROM email_codes WHERE email_hash = ? AND code_hash = ?').bind(emailHash, codeHash).run();
    throw commandError('internal', 'NOT_CONFIGURED', 'We could not send the code. Try again shortly.');
  }
  return { sent: true };
}

const invalid = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'That code is not valid. Request a new one.');

export async function verifyEmail(env: Env, body: unknown, ip: string, now: number): Promise<{ uid: string; sessionId: string }> {
  const uid = await verifyEmailCode(env, body, ip, now);
  return { uid, sessionId: await createSession(env, uid, now) };
}

/**
 * Consumes a sign-in code and returns the account that address signs in to (minted on first use). The web turns it into a
 * cookie session, a phone into a native session: one address, one account, on both (identity isolation 2.2).
 */
export async function verifyEmailCode(env: Env, body: unknown, ip: string, now: number): Promise<string> {
  const b = body as { email?: unknown; code?: unknown } | null;
  const email = normalizeEmail(b?.email);
  if (typeof b?.code !== 'string' || !/^\d{6}$/.test(b.code)) throw invalid();
  const emailHash = await sha256Hex(email);
  await rateLimit(env.DB, `email-verify-ip:${ip}`, 60, HOUR, now);
  // Each code allows 5 guesses and an address gets 5 codes an hour, so without a daily cap a 6-digit code is guessable over
  // time. Past the cap the address is locked until its window turns, correct codes included, with the same answer as a wrong code.
  const failKey = `email-fail:${emailHash}`;
  const fails = await env.DB.prepare('SELECT count FROM rate_limits WHERE key = ? AND ? - window_start < ?').bind(failKey, now, DAY).first<{ count: number }>();
  if ((fails?.count ?? 0) >= MAX_FAILED_PER_DAY) throw invalid();
  // Count the attempt first and in the same statement that checks it, so parallel guesses can't exceed MAX_ATTEMPTS.
  const row = await env.DB.prepare(
    `UPDATE email_codes SET attempts = attempts + 1 WHERE email_hash = ? AND used_at IS NULL AND expires_at > ? AND attempts < ? RETURNING code_hash`,
  ).bind(emailHash, now, MAX_ATTEMPTS).first<{ code_hash: string }>();
  if (!row) throw invalid();
  if (!timingSafeEqual(row.code_hash, await hmacWithSecret(env, 'email-code', `${emailHash}:${b.code}`))) {
    // Only a wrong guess against a live code counts (same fixed-window upsert as rateLimit, but it records instead of throwing).
    const n = await env.DB.prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
       RETURNING count`,
    ).bind(failKey, now, DAY).first<{ count: number }>();
    if (n?.count === MAX_FAILED_PER_DAY) log('email-lockout', { count: n.count }); // no address, hash or code in the event
    throw invalid();
  }
  // Consume exactly the code that was checked: a newer code inserted since the read has a different hash and stays usable.
  const used = await env.DB.prepare('UPDATE email_codes SET used_at = ? WHERE email_hash = ? AND code_hash = ? AND used_at IS NULL')
    .bind(now, emailHash, row.code_hash).run();
  if (!used.meta.changes) throw invalid();
  return upsertIdentity(env, 'email', email, email, true, now);
}
