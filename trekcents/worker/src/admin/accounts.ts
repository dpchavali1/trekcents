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

const PAGE = 50;

/**
 * Security admin only: every sign-in identity, newest first, with the full email (PRIVACY_POLICY.md "Support and
 * administration"). Paged; the page number is the only input and never reaches the SQL text.
 */
export async function listAccounts(env: AdminEnv, url: URL) {
  const page = Math.max(0, Math.min(10_000, Number(url.searchParams.get('page')) || 0));
  const { results } = await env.DB.prepare(
    `SELECT w.uid, w.provider, w.normalized_email, w.created_at, w.last_login_at, w.disabled_at,
       (SELECT COUNT(*) FROM access a WHERE a.uid = w.uid AND a.revoked_at IS NULL AND a.left_at IS NULL) AS active_groups,
       (SELECT COUNT(*) FROM access a WHERE a.uid = w.uid) AS all_groups
     FROM web_identities w ORDER BY w.created_at DESC, w.identity_id LIMIT ?1 OFFSET ?2`,
  ).bind(PAGE + 1, page * PAGE).all<{
    uid: string; provider: string; normalized_email: string | null; created_at: number; last_login_at: number; disabled_at: number | null; active_groups: number; all_groups: number;
  }>();
  const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM web_identities').first<{ n: number }>();
  return {
    page, pageSize: PAGE, hasMore: results.length > PAGE, total: total?.n ?? 0,
    accounts: results.slice(0, PAGE).map((r) => ({
      uid: r.uid, provider: r.provider, email: r.normalized_email, signedUpAt: r.created_at, lastLoginAt: r.last_login_at,
      disabled: r.disabled_at !== null, activeGroups: r.active_groups, allGroups: r.all_groups,
    })),
  };
}

/** Security admin only: every group an account has access to, including ones it left or was removed from, with the group name. Paged like the list. */
export async function accountGroups(env: AdminEnv, url: URL) {
  const uid = url.searchParams.get('uid')?.trim() ?? '';
  if (!UID.test(uid)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid uid.');
  const page = Math.max(0, Math.min(10_000, Number(url.searchParams.get('page')) || 0));
  const { results } = await env.DB.prepare(
    `SELECT a.group_id, a.role, a.joined_at, a.revoked_at, a.left_at, g.name, g.created_at,
       (SELECT COUNT(*) FROM access m WHERE m.group_id = a.group_id AND m.revoked_at IS NULL AND m.left_at IS NULL) AS members
     FROM access a LEFT JOIN groups g ON g.group_id = a.group_id
     WHERE a.uid = ?1 ORDER BY a.joined_at DESC, a.group_id LIMIT ?2 OFFSET ?3`,
  ).bind(uid, PAGE + 1, page * PAGE).all<{ group_id: string; role: string; joined_at: number; revoked_at: number | null; left_at: number | null; name: string | null; created_at: number | null; members: number }>();
  return {
    uid, page, pageSize: PAGE, hasMore: results.length > PAGE,
    groups: results.slice(0, PAGE).map((r) => ({
      groupId: r.group_id, name: r.name, role: r.role, joinedAt: r.joined_at, revokedAt: r.revoked_at, leftAt: r.left_at,
      members: r.members, createdAt: r.created_at,
    })),
  };
}
