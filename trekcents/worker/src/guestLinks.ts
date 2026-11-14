// Guest links: a public, read-only page (GET /g/:token) for people who have not installed MoniSplit. It shows the
// group report (guestReport.ts): balances, who pays whom, and each shared expense with its split. Never receipts,
// repayment notes or account details. Same token model as invites: 128 random bits, only the hash stored, every
// failure looks like "not found".
import { GUEST_LINK_LIMITS, INVITE_TOKEN, parseCreateGuestLink, parseListInvites, parseRevokeGuestLink } from '../../src/domain/groupCommands';
import type { ReportExpense } from '../../src/domain/report';
import { OWNER, WRITE, accessGuard, requireAccess } from './access';
import { RATES, auditStmt, consumeRate, parse, withRetry } from './command';
import { serverAccepts } from './config';
import { randomToken, sha256Hex } from './crypto';
import type { GroupRow, ParticipantRow } from './docs';
import { renderGuestPage } from './guestReport';
import { BRAND_CSP_IMG } from './brandPage';
import { guestLanguage } from './guestStrings';
import type { Env } from './env';
import { commandError } from './errors';

const gate = (env: Env) => {
  if (!serverAccepts(env, 'guestLinks')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Guest links are not available.');
};

interface LinkRow { link_id: string; group_id: string; created_by: string; created_at: number; expires_at: number; revoked_at: number | null }

// Links that still work: not revoked, not expired, and made by someone who still has access (guestPage refuses the
// rest). Departure revokes a member's links; the join also covers links left by members who departed before that.
const liveLinks = (group: string, now: string) =>
  `SELECT COUNT(*) FROM guest_links l JOIN access a ON a.group_id = l.group_id AND a.uid = l.created_by AND a.revoked_at IS NULL
   WHERE l.group_id = ${group} AND l.revoked_at IS NULL AND l.expires_at > ${now}`;
// LIMIT_REACHED (not INVALID_ARGUMENT) so the clients can say what to do: revoke one, or ask the owner to.
const limitReached = () =>
  commandError('resource-exhausted', 'LIMIT_REACHED', 'This group already has the most guest links allowed. Revoke one first.');

export async function createGuestLink(env: Env, uid: string, data: unknown, now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseCreateGuestLink, data);
  await consumeRate(db, RATES.createGuestLink, uid, now);
  return withRetry(async () => {
    // Owner only (owner decision 11-12): the link publishes the whole group report for 30 days. Links editors made
    // before this rule keep working until they expire or are revoked; editors can still list and revoke their own.
    const access = await requireAccess(db, uid, req.groupId, OWNER);
    const active = await db.prepare(`SELECT (${liveLinks('?1', '?2')}) AS n`).bind(req.groupId, now).first<{ n: number }>();
    if ((active?.n ?? 0) >= GUEST_LINK_LIMITS.maxActive) throw limitReached();
    const token = randomToken(16);
    const linkId = crypto.randomUUID();
    const expiresAt = now + req.ttlDays * 86_400_000;
    // The count is part of the insert, so two requests at the limit can't both pass the check above.
    const results = await db.batch([
      accessGuard(db, req.groupId, uid, access.revision),
      db.prepare(
        `INSERT INTO guest_links (link_id, group_id, token_hash, created_by, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (${liveLinks('?2', '?5')}) < ?7`,
      ).bind(linkId, req.groupId, await sha256Hex(token), uid, now, expiresAt, GUEST_LINK_LIMITS.maxActive),
      // Only audit a link that was actually inserted.
      db.prepare(
        `INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
         SELECT ?1, NULL, 'GUEST_LINK_CREATED', ?2, ?3, ?4, NULL, ?5 WHERE EXISTS (SELECT 1 FROM guest_links WHERE link_id = ?4)`,
      ).bind(req.groupId, uid, now, linkId, JSON.stringify({ expiresAt })),
    ]);
    if (!results[1]?.meta.changes) throw limitReached();
    return { linkId, token, expiresAt };
  });
}

// Owners see every link of the group, editors only their own. Never returns a token or its hash.
export async function listGuestLinks(env: Env, uid: string, data: unknown, now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseListInvites, data);
  const access = await requireAccess(db, uid, req.groupId, WRITE);
  const owner = access.role === 'owner';
  // Inactive history has its own limit so it cannot hide a revocable link.
  const scope = `group_id = ?1 ${owner ? '' : 'AND created_by = ?3'}`;
  const active = 'revoked_at IS NULL AND expires_at > ?2';
  const order = 'ORDER BY created_at DESC, link_id DESC';
  const args = owner ? [req.groupId, now] : [req.groupId, now, uid];
  const [live, history] = await db.batch<LinkRow>([
    db.prepare(`SELECT * FROM guest_links WHERE ${scope} AND (${active}) ${order}`).bind(...args),
    db.prepare(`SELECT * FROM guest_links WHERE ${scope} AND NOT (${active}) ${order} LIMIT 50`).bind(...args),
  ]);
  return [...live.results, ...history.results].map((r) => ({ linkId: r.link_id, mine: r.created_by === uid, createdAt: r.created_at, expiresAt: r.expires_at, revokedAt: r.revoked_at }));
}

export async function revokeGuestLink(env: Env, uid: string, data: unknown, now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseRevokeGuestLink, data);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const link = await db.prepare('SELECT * FROM guest_links WHERE link_id = ? AND group_id = ?').bind(req.linkId, req.groupId).first<LinkRow>();
    if (!link) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown guest link.');
    if (access.role !== 'owner' && link.created_by !== uid) throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner or the creator can revoke.', { reason: 'ONLY_OWNER_OR_CREATOR_REVOKES' });
    if (link.revoked_at == null) {
      await db.batch([
        accessGuard(db, req.groupId, uid, access.revision),
        db.prepare('UPDATE guest_links SET revoked_at = ? WHERE link_id = ? AND revoked_at IS NULL').bind(now, req.linkId),
        auditStmt(db, { groupId: req.groupId, type: 'GUEST_LINK_REVOKED', actorUid: uid, at: now, subjectId: req.linkId }),
      ]);
    }
    return { linkId: req.linkId };
  });
}

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
  'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; ${BRAND_CSP_IMG}`,
};
const notFound = () => new Response('Not found.', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

// `acceptLanguage` picks the page language (en, hi or te; English when none of them is asked for).
export async function guestPage(env: Env, token: string, now: number, ip: string, acceptLanguage?: string | null): Promise<Response> {
  if (!serverAccepts(env, 'guestLinks') || !INVITE_TOKEN.test(token)) return notFound();
  try {
    await consumeRate(env.DB, RATES.guestPageIp, ip, now);
  } catch {
    return new Response('Too many requests. Try again later.', { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '3600' } });
  }
  const db = env.DB;
  const link = await db.prepare('SELECT l.* FROM guest_links l JOIN access a ON a.group_id = l.group_id AND a.uid = l.created_by AND a.revoked_at IS NULL WHERE l.token_hash = ?') // a removed creator's links stop working
    .bind(await sha256Hex(token)).first<LinkRow>();
  if (!link || link.revoked_at != null || link.expires_at <= now) return notFound();
  const [group, participants, expenses, categories] = await Promise.all([
    db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(link.group_id).first<GroupRow>(),
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(link.group_id).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL').bind(link.group_id).all<{ doc_json: string }>(),
    db.prepare('SELECT category_id, label FROM categories WHERE group_id = ?').bind(link.group_id).all<{ category_id: string; label: string }>(),
  ]);
  if (!group) return notFound();
  try {
    const labels = new Map(categories.results.map((c) => [c.category_id, c.label]));
    const lang = guestLanguage(acceptLanguage);
    return new Response(renderGuestPage(group, participants.results, expenses.results.map((r) => JSON.parse(r.doc_json) as ReportExpense), labels, now, lang),
      { headers: { ...HEADERS, 'content-language': lang, vary: 'Accept-Language' } });
  } catch {
    return new Response('This group cannot be shown right now.', { status: 500, headers: { 'cache-control': 'no-store' } });
  }
}
