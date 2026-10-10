import { sha256Hex, timingSafeEqual } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { rateLimit } from '../ratelimit';
import { upsertIdentity } from './identity';
import { createSession, hmacWithSecret } from './session';

export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
const HOUR = 3_600_000;

export interface EmailSender { sendCode(to: string, code: string): Promise<void> }

/** Dev/test sender: keeps codes in memory and prints nothing. Only reachable when WEB_AUTH_MODE=mock. */
export const outbox: { to: string; code: string }[] = [];
export const consoleSender: EmailSender = {
  async sendCode(to, code) { outbox.push({ to, code }); },
};

/** Live sending is an OWNER decision (D3). Until a provider is wired, live mode sends nothing. */
export function senderFor(env: Env): EmailSender | null {
  return env.WEB_AUTH_MODE === 'mock' ? consoleSender : null;
}

export function normalizeEmail(raw: unknown): string {
  const e = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (e.length < 3 || e.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter a valid email address.');
  return e;
}

function sixDigits(): string {
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= 4_294_000_000); // 4,294,000,000 = 1,000,000 × 4,294: no modulo bias
  return String(buf[0] % 1_000_000).padStart(6, '0');
}

// All addresses get the same response when delivery is configured. Without a sender,
// reject every address before creating a code that nobody can receive.
export async function startEmail(env: Env, body: unknown, ip: string, now: number): Promise<{ sent: true }> {
  const sender = senderFor(env);
  if (!sender) throw commandError('failed-precondition', 'NOT_CONFIGURED', 'Email sign-in is not available.');
  const email = normalizeEmail((body as { email?: unknown } | null)?.email);
  const emailHash = await sha256Hex(email);
  await rateLimit(env.DB, `email-start-ip:${ip}`, 20, HOUR, now);
  await rateLimit(env.DB, `email-start:${emailHash}`, 5, HOUR, now);
  const code = sixDigits();
  await env.DB.prepare(
    `INSERT INTO email_codes (email_hash, code_hash, attempts, expires_at, used_at) VALUES (?1, ?2, 0, ?3, NULL)
     ON CONFLICT (email_hash) DO UPDATE SET code_hash = ?2, attempts = 0, expires_at = ?3, used_at = NULL`,
  ).bind(emailHash, await hmacWithSecret(env, 'email-code', `${emailHash}:${code}`), now + CODE_TTL_MS).run();
  await sender.sendCode(email, code);
  return { sent: true };
}

const invalid = () => commandError('unauthenticated', 'AUTH_REQUIRED', 'That code is not valid. Request a new one.');

export async function verifyEmail(env: Env, body: unknown, ip: string, now: number): Promise<{ uid: string; sessionId: string }> {
  const b = body as { email?: unknown; code?: unknown } | null;
  const email = normalizeEmail(b?.email);
  if (typeof b?.code !== 'string' || !/^\d{6}$/.test(b.code)) throw invalid();
  const emailHash = await sha256Hex(email);
  await rateLimit(env.DB, `email-verify-ip:${ip}`, 60, HOUR, now);
  // Count the attempt first and in the same statement that checks it, so parallel guesses can't exceed MAX_ATTEMPTS.
  const row = await env.DB.prepare(
    `UPDATE email_codes SET attempts = attempts + 1 WHERE email_hash = ? AND used_at IS NULL AND expires_at > ? AND attempts < ? RETURNING code_hash`,
  ).bind(emailHash, now, MAX_ATTEMPTS).first<{ code_hash: string }>();
  if (!row) throw invalid();
  if (!timingSafeEqual(row.code_hash, await hmacWithSecret(env, 'email-code', `${emailHash}:${b.code}`))) throw invalid();
  const used = await env.DB.prepare('UPDATE email_codes SET used_at = ? WHERE email_hash = ? AND used_at IS NULL').bind(now, emailHash).run();
  if (!used.meta.changes) throw invalid();
  const uid = await upsertIdentity(env, 'email', email, email, true, now);
  return { uid, sessionId: await createSession(env, uid, now) };
}
