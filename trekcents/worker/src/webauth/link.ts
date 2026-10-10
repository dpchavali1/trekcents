import { withRetry } from '../command';
import { sha256Hex } from '../crypto';
import type { Env } from '../env';
import { commandError } from '../errors';
import { rateLimit } from '../ratelimit';

const CODE_TTL_MS = 5 * 60_000;
const invalidCode = () => commandError('not-found', 'LINK_CODE_INVALID', 'That code is not valid. Ask the phone for a new one.');

/** Phone command v2CreateWebLinkCode: an 8-digit single-use code, stored hashed. A new code replaces the phone's unused ones. */
export async function createWebLinkCode(env: Env, uid: string, _data: unknown, now: number) {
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

/**
 * POST /api/v1/auth/link: the signed-in web session takes over the phone's uid. Groups the web-only uid had are merged
 * onto the phone uid (the phone's own row wins when both belong to a group). One web account per phone.
 */
export async function redeemWebLink(env: Env, webUid: string, data: unknown, ip: string, now: number) {
  await rateLimit(env.DB, `linkRedeem:${webUid}`, 10, 600_000, now);
  await rateLimit(env.DB, `linkRedeemIp:${ip}`, 30, 3600_000, now);
  const code = (data as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^\d{8}$/.test(code)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Enter the 8-digit code.');
  const codeHash = await sha256Hex(code);
  const row = await env.DB.prepare('SELECT uid, expires_at, used_at FROM link_codes WHERE code_hash = ?').bind(codeHash).first<{ uid: string; expires_at: number; used_at: number }>();
  if (!row || row.used_at !== 0 || row.expires_at <= now) throw invalidCode();
  const phoneUid = row.uid;
  const db = env.DB;
  // A plain UPDATE succeeds with zero affected rows if the phone replaced the code after our lookup.
  // The NOT NULL guard must also reject that missing row inside the same transaction as the merge.
  const markUsed = db.prepare(`INSERT INTO link_codes (code_hash, uid, created_at, expires_at, used_at)
    SELECT ?1, ?2, 0, 0, CASE WHEN EXISTS (
      SELECT 1 FROM link_codes WHERE code_hash = ?1 AND uid = ?2 AND used_at = 0 AND expires_at > ?3
    ) THEN ?3 ELSE NULL END
    ON CONFLICT (code_hash) DO UPDATE SET used_at = excluded.used_at`).bind(codeHash, phoneUid, now);
  try {
    if (phoneUid === webUid) { await markUsed.run(); return { uid: phoneUid }; }
    const taken = await db.prepare('SELECT 1 AS x FROM web_identities WHERE uid = ? LIMIT 1').bind(phoneUid).first();
    if (taken) throw commandError('already-exists', 'ALREADY_LINKED', 'This phone is already linked to a web account.');
    const shared = 'group_id IN (SELECT group_id FROM access WHERE uid = ?2)';
    await db.batch([
      markUsed,
      db.prepare(`UPDATE participants SET claimed_by_uid = NULL WHERE claimed_by_uid = ?1 AND ${shared}`).bind(webUid, phoneUid),
      db.prepare(`DELETE FROM access WHERE uid = ?1 AND ${shared}`).bind(webUid, phoneUid),
      db.prepare('UPDATE participants SET claimed_by_uid = ? WHERE claimed_by_uid = ?').bind(phoneUid, webUid),
      db.prepare('UPDATE access SET uid = ? WHERE uid = ?').bind(phoneUid, webUid),
      db.prepare('UPDATE web_identities SET uid = ? WHERE uid = ?').bind(phoneUid, webUid),
      db.prepare('UPDATE web_sessions SET uid = ? WHERE uid = ?').bind(phoneUid, webUid),
    ]);
  } catch (e) {
    if (e instanceof Error && /constraint|SQLITE_/i.test(e.message)) throw invalidCode(); // lost the single-use race
    throw e;
  }
  return { uid: phoneUid };
}
