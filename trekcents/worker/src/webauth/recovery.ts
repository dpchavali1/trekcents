import { withRetry } from '../command';
import { randomToken, sha256Hex } from '../crypto';
import type { Env } from '../env';
import { jwtSecrets } from '../env';
import { commandError } from '../errors';
import { signToken } from '../jwt';
import { rateLimit } from '../ratelimit';

const CODE_TTL_MS = 5 * 60_000;
const invalidCode = () => commandError('not-found', 'RECOVERY_CODE_INVALID', 'That code is not valid. Make a new one on the web.');

/** POST /api/v1/auth/recovery-code: an 8-digit single-use code for the signed-in account, stored hashed. A new code replaces the unused ones. */
export async function createRecoveryCode(env: Env, uid: string, now: number) {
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

/**
 * Phone command v2RecoverAccount: the fresh install (caller, an anonymous uid) takes over the account's uid. In one batch the
 * code is consumed, the account gets a new device secret (the old phone's stops working), and whatever the throwaway uid
 * already held is merged onto the account (the account's own row wins when both belong to a group). The phone stores the
 * returned identity and signs in as the account from then on.
 */
export async function recoverAccount(env: Env, callerUid: string, data: unknown, now: number, ip = '') {
  const db = env.DB;
  await rateLimit(db, `recoverRedeem:${callerUid}`, 5, 600_000, now);
  if (ip) await rateLimit(db, `recoverRedeemIp:${ip}`, 30, 3600_000, now);
  const code = (data as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter the 8-digit code.');
  const codeHash = await sha256Hex(code);
  const row = await db.prepare('SELECT uid, expires_at, used_at FROM recovery_codes WHERE code_hash = ?').bind(codeHash).first<{ uid: string; expires_at: number; used_at: number }>();
  if (!row || row.used_at !== 0 || row.expires_at <= now) throw invalidCode();
  const uid = row.uid;
  if (uid === callerUid) throw invalidCode();
  const deviceSecret = randomToken(32);
  const secretHash = await sha256Hex(deviceSecret);
  // A plain UPDATE succeeds with zero rows if the code was replaced after our lookup; this row-level guard aborts the batch instead.
  const markUsed = db.prepare(`INSERT INTO recovery_codes (code_hash, uid, created_at, expires_at, used_at)
    SELECT ?1, ?2, 0, 0, CASE WHEN EXISTS (
      SELECT 1 FROM recovery_codes WHERE code_hash = ?1 AND uid = ?2 AND used_at = 0 AND expires_at > ?3
    ) THEN ?3 ELSE NULL END
    ON CONFLICT (code_hash) DO UPDATE SET used_at = excluded.used_at`).bind(codeHash, uid, now);
  const shared = 'group_id IN (SELECT group_id FROM access WHERE uid = ?2)';
  try {
    await db.batch([
      markUsed,
      db.prepare(`UPDATE participants SET claimed_by_uid = NULL WHERE claimed_by_uid = ?1 AND ${shared}`).bind(callerUid, uid),
      db.prepare(`DELETE FROM access WHERE uid = ?1 AND ${shared}`).bind(callerUid, uid),
      db.prepare('UPDATE participants SET claimed_by_uid = ? WHERE claimed_by_uid = ?').bind(uid, callerUid),
      db.prepare('UPDATE access SET uid = ? WHERE uid = ?').bind(uid, callerUid),
      db.prepare('DELETE FROM push_tokens WHERE uid = ?').bind(uid),
      db.prepare('UPDATE push_tokens SET uid = ? WHERE uid = ?').bind(uid, callerUid),
      db.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES (?1, ?2, ?2, ?3)
        ON CONFLICT (uid) DO UPDATE SET secret_hash = excluded.secret_hash, last_seen_at = excluded.last_seen_at`).bind(uid, now, secretHash),
      db.prepare('DELETE FROM devices WHERE uid = ?').bind(callerUid),
    ]);
  } catch (e) {
    if (e instanceof Error && /constraint|SQLITE_/i.test(e.message)) throw invalidCode(); // lost the single-use race
    throw e;
  }
  const { token, expiresAt } = await signToken(uid, jwtSecrets(env), now);
  return { uid, deviceSecret, accessToken: token, expiresAt };
}
