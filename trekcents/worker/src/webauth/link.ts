import { withRetry } from '../command';
import { sha256Hex } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { rateLimit } from '../ratelimit';
import { refuseRetiredCodes } from './enroll';
import { CODE_REDEEM_ACCOUNT_BUDGET, CODE_REDEEM_BUDGET,hasHistory, identityInUse, retryRedeem } from './fresh';

const CODE_TTL_MS = 5 * 60_000;
const invalidCode = () => commandError('not-found', 'LINK_CODE_INVALID', 'That code is not valid. Ask the phone for a new one.');

/** Phone command v2CreateWebLinkCode: an 8-digit single-use code, stored hashed. A new code replaces the phone's unused ones. */
export async function createWebLinkCode(env: Env, uid: string, _data: unknown, now: number) {
  await refuseRetiredCodes(env, uid);
  await rateLimit(env.DB, `linkCreate:${uid}`, 10, 3600_000, now);
  return withRetry(async () => {
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, '0');
    const expiresAt = now + CODE_TTL_MS;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM link_codes WHERE uid = ? AND used_at = 0').bind(uid),
      env.DB.prepare('INSERT INTO link_codes (code_hash, uid, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(code), uid, now, expiresAt),
    ]);
    return { code, expiresAt };
  });
}

const webInUse = identityInUse("This web account already has its own groups, so it can't take over a phone's account. Sign in on the web with a new account to link this phone.");
// The web uid must be a throwaway: no group history (fresh.ts) and not itself a phone's account.
const webUsed = (p: string) => `(${hasHistory(p)} OR EXISTS (SELECT 1 FROM devices WHERE uid = ${p}))`;

/**
 * POST /api/v1/auth/link: the signed-in web session takes over the phone's uid; its web login now signs in to the phone's
 * account. Nothing is merged: a web uid holding any membership, claim, vote or history is refused (IDENTITY_IN_USE) and the
 * code stays usable. One web account per phone.
 */
export async function redeemWebLink(env: Env, webUid: string, data: unknown, ip: string, now: number) {
  await rateLimit(env.DB, `linkRedeem:${webUid}`, 10, 600_000, now);
  await rateLimit(env.DB, `linkRedeemIp:${ip}`, 30, 3600_000, now);
  const code = (data as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter the 8-digit code.');
  await rateLimit(env.DB, `linkRedeemDay:${webUid}`, CODE_REDEEM_ACCOUNT_BUDGET.limit, CODE_REDEEM_ACCOUNT_BUDGET.windowMs, now);
  await rateLimit(env.DB, 'linkRedeemAll',CODE_REDEEM_BUDGET.limit, CODE_REDEEM_BUDGET.windowMs, now);
  const codeHash = await sha256Hex(code);
  const db = env.DB;
  const phoneUid = await retryRedeem(async () => {
    const row = await db.prepare('SELECT uid, expires_at, used_at FROM link_codes WHERE code_hash = ?').bind(codeHash).first<{ uid: string; expires_at: number; used_at: number }>();
    if (!row || row.used_at !== 0 || row.expires_at <= now) throw invalidCode();
    const phoneUid = row.uid;
    // A plain UPDATE succeeds with zero affected rows if the phone replaced the code after our lookup, and the web uid
    // could join a group after the check below. The NOT NULL guard rejects either inside the same transaction.
    const markUsed = (guardWeb: boolean) => db.prepare(`INSERT INTO link_codes (code_hash, uid, created_at, expires_at, used_at)
      SELECT ?1, ?2, 0, 0, CASE WHEN EXISTS (
        SELECT 1 FROM link_codes WHERE code_hash = ?1 AND uid = ?2 AND used_at = 0 AND expires_at > ?3
      ) ${guardWeb ? `AND NOT ${webUsed('?4')}` : ''} THEN ?3 ELSE NULL END
      ON CONFLICT (code_hash) DO UPDATE SET used_at = excluded.used_at`).bind(codeHash, phoneUid, now, ...(guardWeb ? [webUid] : []));
    if (phoneUid === webUid) { await markUsed(false).run(); return phoneUid; }
    await refuseRetiredCodes(env, phoneUid); // email added after the code was made; the code stays unused
    const taken = await db.prepare('SELECT 1 AS x FROM web_identities WHERE uid = ? LIMIT 1').bind(phoneUid).first();
    if (taken) throw commandError('already-exists', 'ALREADY_LINKED', 'This phone is already linked to a web account.');
    const used = await db.prepare(`SELECT ${webUsed('?1')} AS used`).bind(webUid).first<{ used: number }>();
    if (used?.used) throw webInUse();
    await db.batch([
      markUsed(true),
      db.prepare('UPDATE web_identities SET uid = ? WHERE uid = ?').bind(phoneUid, webUid),
      db.prepare('UPDATE web_sessions SET uid = ? WHERE uid = ?').bind(phoneUid, webUid),
    ]);
    return phoneUid;
  }, invalidCode); // lost the single-use race
  return { uid: phoneUid };
}
