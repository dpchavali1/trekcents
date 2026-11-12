import { withRetry } from '../command';
import { randomToken, sha256Hex } from '../crypto';
import type { Env } from '../env';
import { tokenKeys } from '../env';
import { commandError } from '../errors';
import { signToken } from '../jwt';
import { rateLimit } from '../ratelimit';
import { refuseRetiredCodes } from './enroll';
import { CODE_REDEEM_ACCOUNT_BUDGET, CODE_REDEEM_BUDGET,hasHistory, identityInUse, retryRedeem } from './fresh';

const CODE_TTL_MS = 5 * 60_000;
const invalidCode = () => commandError('not-found', 'RECOVERY_CODE_INVALID', 'That code is not valid. Make a new one on the web.');

/** POST /api/v1/auth/recovery-code: an 8-digit single-use code for the signed-in account, stored hashed. A new code replaces the unused ones. */
export async function createRecoveryCode(env: Env, uid: string, now: number) {
  await refuseRetiredCodes(env, uid);
  await rateLimit(env.DB, `recoveryCreate:${uid}`, 10, 3600_000, now);
  return withRetry(async () => {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, '0');
    const expiresAt = now + CODE_TTL_MS;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM recovery_codes WHERE uid = ? AND used_at = 0').bind(uid),
      env.DB.prepare('INSERT INTO recovery_codes (code_hash, uid, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(code), uid, now, expiresAt),
    ]);
    return { code, expiresAt };
  });
}

const callerInUse = identityInUse('This phone is signed in to an account that already has groups. Reset this phone in Settings first, then use the same code again.');
// The caller must be a throwaway: no group history (fresh.ts) and no web login of its own.
const callerUsed = (p: string) => `(${hasHistory(p)} OR EXISTS (SELECT 1 FROM web_identities WHERE uid = ${p}))`;

/**
 * Phone command v2RecoverAccount: the fresh install (caller, an anonymous uid) takes over the account's uid. In one batch the
 * code is consumed, the account gets a new device secret (the old phone's stops working) and the throwaway uid is retired.
 * Nothing is merged: a caller holding any membership, claim, vote or history is refused (IDENTITY_IN_USE) and the code stays
 * usable. The phone stores the returned identity and signs in as the account from then on.
 */
export async function recoverAccount(env: Env, callerUid: string, data: unknown, now: number, ip = '') {
  const db = env.DB;
  await rateLimit(db, `recoverRedeem:${callerUid}`, 5, 600_000, now);
  if (ip) await rateLimit(db, `recoverRedeemIp:${ip}`, 30, 3600_000, now);
  const code = (data as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter the 8-digit code.');
  await rateLimit(db, `recoverRedeemDay:${callerUid}`, CODE_REDEEM_ACCOUNT_BUDGET.limit, CODE_REDEEM_ACCOUNT_BUDGET.windowMs, now);
  await rateLimit(db, 'recoverRedeemAll',CODE_REDEEM_BUDGET.limit, CODE_REDEEM_BUDGET.windowMs, now);
  const codeHash = await sha256Hex(code);
  const deviceSecret = randomToken(32);
  const secretHash = await sha256Hex(deviceSecret);
  const uid = await retryRedeem(async () => {
    const row = await db.prepare('SELECT uid, expires_at, used_at FROM recovery_codes WHERE code_hash = ?').bind(codeHash).first<{ uid: string; expires_at: number; used_at: number }>();
    if (!row || row.used_at !== 0 || row.expires_at <= now) throw invalidCode();
    const uid = row.uid;
    if (uid === callerUid) throw invalidCode();
    await refuseRetiredCodes(env, uid); // email added after the code was made; the code stays unused
    const used = await db.prepare(`SELECT ${callerUsed('?1')} AS used`).bind(callerUid).first<{ used: number }>();
    if (used?.used) throw callerInUse();
    // A plain UPDATE succeeds with zero rows if the code was replaced after our lookup, and the caller could join a group
    // after the check above; this row-level guard aborts the batch in either case.
    const markUsed = db.prepare(`INSERT INTO recovery_codes (code_hash, uid, created_at, expires_at, used_at)
      SELECT ?1, ?2, 0, 0, CASE WHEN EXISTS (
        SELECT 1 FROM recovery_codes WHERE code_hash = ?1 AND uid = ?2 AND used_at = 0 AND expires_at > ?3
      ) AND NOT ${callerUsed('?4')} THEN ?3 ELSE NULL END
      ON CONFLICT (code_hash) DO UPDATE SET used_at = excluded.used_at`).bind(codeHash, uid, now, callerUid);
    await db.batch([
      markUsed,
      // The push token is this phone's; it follows the phone to the account it now signs in as.
      db.prepare('DELETE FROM push_tokens WHERE uid = ?').bind(uid),
      db.prepare('UPDATE push_tokens SET uid = ? WHERE uid = ?').bind(uid, callerUid),
      // Advancing auth_gen revokes every bearer token the old phone still holds; the new phone signs in with the new generation.
      db.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES (?1, ?2, ?2, ?3)
        ON CONFLICT (uid) DO UPDATE SET secret_hash = excluded.secret_hash, last_seen_at = excluded.last_seen_at, auth_gen = devices.auth_gen + 1`).bind(uid, now, secretHash),
      db.prepare('DELETE FROM devices WHERE uid = ?').bind(callerUid),
      // Recovery is for a lost phone: the account's signed-in sessions end too (design, "Protection across devices").
      db.prepare('UPDATE native_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid),
    ]);
    return uid;
  }, invalidCode); // lost the single-use race
  const gen = (await db.prepare('SELECT auth_gen FROM devices WHERE uid = ?').bind(uid).first<{ auth_gen: number }>())?.auth_gen ?? 0;
  const { token, expiresAt } = await signToken(uid, tokenKeys(env), now, gen);
  return { uid, deviceSecret, accessToken: token, expiresAt };
}
