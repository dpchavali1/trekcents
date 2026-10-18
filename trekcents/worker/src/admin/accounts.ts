import { commandError } from '../errors';
import type { AdminEnv } from './env';

/** "alice@gmail.com" -> "a***@gmail.com". The domain stays: support needs the provider, not the person. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

const UID = /^[A-Za-z0-9_-]{8,64}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;

/** Exact match only: a normalized email or a uid. No prefix search, no listing, no merging of linked identities (audit 2.5). */
export async function lookupAccount(env: AdminEnv, url: URL, now: number) {
  const emailQ = url.searchParams.get('email')?.trim().toLowerCase();
  const uidQ = url.searchParams.get('uid')?.trim();
  if (!!emailQ === !!uidQ) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Give exactly one of email or uid.');
  if (emailQ && !EMAIL.test(emailQ)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid email.');
  if (uidQ && !UID.test(uidQ)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid uid.');

  const db = env.DB;
  let uids: string[];
  if (emailQ) {
    // One email can sit on several identities (separate uids by design); report each, never merge.
    const r = await db.prepare('SELECT DISTINCT uid FROM web_identities WHERE normalized_email = ? LIMIT 5').bind(emailQ).all<{ uid: string }>();
    uids = r.results.map((x) => x.uid);
  } else {
    const hit = await db.prepare(
      `SELECT ?1 AS uid WHERE EXISTS (SELECT 1 FROM devices WHERE uid = ?1) OR EXISTS (SELECT 1 FROM web_identities WHERE uid = ?1)`,
    ).bind(uidQ).first<{ uid: string }>();
    uids = hit ? [hit.uid] : [];
  }

  const accounts = [];
  for (const uid of uids) {
    const [device, identities, web, native, memberships, lock] = await Promise.all([
      db.prepare('SELECT created_at, last_seen_at FROM devices WHERE uid = ?').bind(uid).first<{ created_at: number; last_seen_at: number }>(),
      db.prepare('SELECT provider, normalized_email, email_verified, created_at, last_login_at, disabled_at FROM web_identities WHERE uid = ? ORDER BY created_at').bind(uid)
        .all<{ provider: string; normalized_email: string | null; email_verified: number; created_at: number; last_login_at: number; disabled_at: number | null }>(),
      db.prepare('SELECT COUNT(*) AS n FROM web_sessions WHERE uid = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND absolute_expires_at > ?2').bind(uid, now).first<{ n: number }>(),
      db.prepare('SELECT COUNT(*) AS n FROM native_sessions WHERE uid = ?1 AND revoked_at IS NULL AND idle_expires_at > ?2').bind(uid, now).first<{ n: number }>(),
      db.prepare('SELECT group_id, role, joined_at FROM access WHERE uid = ? AND revoked_at IS NULL ORDER BY joined_at LIMIT 50').bind(uid).all<{ group_id: string; role: string; joined_at: number }>(),
      db.prepare('SELECT locked_at FROM account_locks WHERE uid = ?').bind(uid).first<{ locked_at: number }>(),
    ]);
    accounts.push({
      uid,
      locked: lock ? { at: lock.locked_at } : null,
      device: device ? { createdAt: device.created_at, lastSeenAt: device.last_seen_at } : null,
      identities: identities.results.map((i) => ({
        provider: i.provider, email: maskEmail(i.normalized_email), emailVerified: !!i.email_verified,
        createdAt: i.created_at, lastLoginAt: i.last_login_at, disabled: i.disabled_at !== null,
      })),
      activeSessions: { web: web?.n ?? 0, native: native?.n ?? 0 },
      groups: memberships.results.map((m) => ({ groupId: m.group_id, role: m.role, joinedAt: m.joined_at })),
    });
  }
  return { accounts };
}
