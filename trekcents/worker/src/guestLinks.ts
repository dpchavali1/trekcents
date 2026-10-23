// Guest balance links: a public, read-only page (GET /g/:token) for people who have not installed MoniSplit. It shows
// who owes whom and each person's balance, never individual expenses, receipts or account details. Same token model
// as invites: 128 random bits, only the hash stored, every failure looks like "not found".
import { GUEST_LINK_LIMITS, INVITE_TOKEN, parseCreateGuestLink, parseListInvites, parseRevokeGuestLink } from '../../src/domain/groupCommands';
import { formatMoney } from '../../src/domain/money';
import type { Expense } from '../../src/domain/allocate';
import { suggestTransfers, summarize } from '../../src/domain/settle';
import { WRITE, accessGuard, requireAccess } from './access';
import { RATES, auditStmt, consumeRate, parse, withRetry } from './command';
import { serverAccepts } from './config';
import { randomToken, sha256Hex } from './crypto';
import type { GroupRow, ParticipantRow } from './docs';
import { participantDoc } from './docs';
import type { Env } from './env';
import { commandError } from './errors';

const gate = (env: Env) => {
  if (!serverAccepts(env, 'guestLinks')) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Guest links are not available.');
};

interface LinkRow { link_id: string; group_id: string; created_by: string; created_at: number; expires_at: number; revoked_at: number | null }

export async function createGuestLink(env: Env, uid: string, data: unknown, now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseCreateGuestLink, data);
  await consumeRate(db, RATES.createGuestLink, uid, now);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const active = await db.prepare('SELECT COUNT(*) AS n FROM guest_links WHERE group_id = ? AND revoked_at IS NULL AND expires_at > ?')
      .bind(req.groupId, now).first<{ n: number }>();
    if ((active?.n ?? 0) >= GUEST_LINK_LIMITS.maxActive) {
      throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'This group already has the most guest links allowed. Revoke one first.');
    }
    const token = randomToken(16);
    const linkId = crypto.randomUUID();
    const expiresAt = now + req.ttlDays * 86_400_000;
    // The count is part of the insert, so two requests at the limit can't both pass the check above.
    const results = await db.batch([
      accessGuard(db, req.groupId, uid, access.revision),
      db.prepare(
        `INSERT INTO guest_links (link_id, group_id, token_hash, created_by, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6
         WHERE (SELECT COUNT(*) FROM guest_links WHERE group_id = ?2 AND revoked_at IS NULL AND expires_at > ?5) < ?7`,
      ).bind(linkId, req.groupId, await sha256Hex(token), uid, now, expiresAt, GUEST_LINK_LIMITS.maxActive),
      // Only audit a link that was actually inserted.
      db.prepare(
        `INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
         SELECT ?1, NULL, 'GUEST_LINK_CREATED', ?2, ?3, ?4, NULL, ?5 WHERE EXISTS (SELECT 1 FROM guest_links WHERE link_id = ?4)`,
      ).bind(req.groupId, uid, now, linkId, JSON.stringify({ expiresAt })),
    ]);
    if (!results[1]?.meta.changes) {
      throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'This group already has the most guest links allowed. Revoke one first.');
    }
    return { linkId, token, expiresAt };
  });
}

// Owners see every link of the group, editors only their own. Never returns a token or its hash.
export async function listGuestLinks(env: Env, uid: string, data: unknown, _now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseListInvites, data);
  const access = await requireAccess(db, uid, req.groupId, WRITE);
  const owner = access.role === 'owner';
  const rows = await db.prepare(`SELECT * FROM guest_links WHERE group_id = ? ${owner ? '' : 'AND created_by = ?'} ORDER BY created_at DESC LIMIT 50`)
    .bind(...(owner ? [req.groupId] : [req.groupId, uid])).all<LinkRow>();
  return rows.results.map((r) => ({ linkId: r.link_id, mine: r.created_by === uid, createdAt: r.created_at, expiresAt: r.expires_at, revokedAt: r.revoked_at }));
}

export async function revokeGuestLink(env: Env, uid: string, data: unknown, now: number) {
  gate(env);
  const db = env.DB;
  const req = parse(parseRevokeGuestLink, data);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const link = await db.prepare('SELECT * FROM guest_links WHERE link_id = ? AND group_id = ?').bind(req.linkId, req.groupId).first<LinkRow>();
    if (!link) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown guest link.');
    if (access.role !== 'owner' && link.created_by !== uid) throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner or the creator can revoke.');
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

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
};
const notFound = () => new Response('Not found.', { status: 404, headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

export function renderGuestPage(group: GroupRow, participants: ParticipantRow[], expenses: Expense[], asOf: number): string {
  const { people } = summarize(expenses, participants.map(participantDoc), group.start_date);
  const name = new Map(participants.map((p) => [p.participant_id, p.display_name]));
  const money = (minor: number) => esc(formatMoney(minor, group.currency_code));
  const transfers = suggestTransfers(people);
  const rows = participants.filter((p) => people.has(p.participant_id)).map((p) => ({ n: p.display_name, b: people.get(p.participant_id)!.balanceMinor }));
  const when = new Date(asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(group.name)} · balances</title>
<style>
  :root { color-scheme: light dark; --bg: #f7f7f5; --fg: #1c1c1a; --muted: #5f5f5a; --good: #1f6f5c; --bad: #a33a2b; --card: #fff; --line: #e3e3de; }
  @media (prefers-color-scheme: dark) { :root { --bg: #121211; --fg: #ededea; --muted: #a3a39d; --good: #5cc2a6; --bad: #f08a79; --card: #1d1d1b; --line: #2f2f2c; } }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 32rem; margin: 0 auto; padding: 32px 16px; display: grid; gap: 16px; }
  .card { background: var(--card); border-radius: 16px; padding: 20px; }
  h1 { font-size: 1.4rem; margin: 0; } h2 { font-size: 1.05rem; margin: 0 0 8px; }
  p, .muted { color: var(--muted); margin: 0; font-size: 0.9rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
  li:last-child { border-bottom: 0; }
  .good { color: var(--good); } .bad { color: var(--bad); } b { font-variant-numeric: tabular-nums; }
</style>
</head>
<body>
<main>
  <div><h1>${esc(group.name)}</h1><p>Shared balances · updated ${esc(when)}</p></div>
  <div class="card"><h2>Who pays whom</h2>
  ${transfers.length ? `<ul>${transfers.map((t) => `<li><span>${esc(name.get(t.fromParticipantId) ?? '?')} pays ${esc(name.get(t.toParticipantId) ?? '?')}</span><b>${money(t.amountMinor)}</b></li>`).join('')}</ul>` : '<p>Everyone is even.</p>'}
  </div>
  <div class="card"><h2>Balances</h2>
  <ul>${rows.map((r) => `<li><span>${esc(r.n)}</span><b class="${r.b > 0 ? 'good' : r.b < 0 ? 'bad' : ''}">${r.b > 0 ? 'gets back ' : r.b < 0 ? 'owes ' : ''}${money(Math.abs(r.b))}</b></li>`).join('')}</ul>
  </div>
  <p class="muted">A read-only view shared by a group member. It is a snapshot of the group's shared expenses and cannot change anything. MoniSplit never moves money.</p>
</main>
</body>
</html>`;
}

export async function guestPage(env: Env, token: string, now: number, ip: string): Promise<Response> {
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
  const [group, participants, expenses] = await Promise.all([
    db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(link.group_id).first<GroupRow>(),
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(link.group_id).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL').bind(link.group_id).all<{ doc_json: string }>(),
  ]);
  if (!group) return notFound();
  try {
    return new Response(renderGuestPage(group, participants.results, expenses.results.map((r) => JSON.parse(r.doc_json) as Expense), now), { headers: HEADERS });
  } catch {
    return new Response('This group cannot be shown right now.', { status: 500, headers: { 'cache-control': 'no-store' } });
  }
}
