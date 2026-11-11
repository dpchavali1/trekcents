import { commandError } from '../errors';
import { commitWithAudit } from './audit';
import { actorGuard } from './actions';
import type { AdminSession } from './auth';
import type { AdminEnv } from './env';

export const CASE_CATEGORIES = ['sign-in', 'account-recovery', 'invite', 'sync', 'receipt', 'notification', 'deletion', 'membership', 'settlement', 'other'] as const;
export const CASE_STATUSES = ['open', 'waiting', 'closed'] as const;
type Category = (typeof CASE_CATEGORIES)[number];
type Status = (typeof CASE_STATUSES)[number];

const UID = /^[A-Za-z0-9_-]{8,64}$/;
const GROUP_ID = /^[A-Za-z0-9_-]{4,64}$/;
const bad = (m: string) => commandError('invalid-argument', 'INVALID_ARGUMENT', m);

const text = (v: unknown, max: number, what: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw bad(`${what} is required (max ${max} characters).`);
  return v.trim();
};
const opt = (v: unknown, re: RegExp, what: string) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !re.test(v)) throw bad(`Invalid ${what}.`);
  return v;
};
const caseRef = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw bad('Invalid case.');
  return n;
};

interface CaseRow { case_ref: number; category: Category; status: Status; summary: string; account_uid: string | null; group_id: string | null; opened_by: string; created_at: number; updated_at: number; closed_at: number | null }
const shape = (r: CaseRow) => ({
  ref: `MS-${r.case_ref}`, id: r.case_ref, category: r.category, status: r.status, summary: r.summary, accountUid: r.account_uid, groupId: r.group_id,
  openedBy: r.opened_by, createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
});

export async function createCase(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const category = body.category;
  if (typeof category !== 'string' || !(CASE_CATEGORIES as readonly string[]).includes(category)) throw bad('Invalid category.');
  const summary = text(body.summary, 200, 'Summary');
  const uid = opt(body.accountUid, UID, 'account uid');
  const groupId = opt(body.groupId, GROUP_ID, 'group id');
  // The ref is chosen before the batch so the audit row (hashed up front) can name it. Both tables are purged (closed cases
  // after 365 days, audits after 730), so the high-water mark is support_cases' AUTOINCREMENT counter in sqlite_sequence,
  // which SQLite raises on an explicit insert too and never lowers: a purged case's number is never handed out again.
  // A concurrent create collides on the primary key and retries.
  return commitWithAudit(env.DB, now, async () => {
    const top = await env.DB.prepare(`SELECT MAX(n) AS n FROM (SELECT MAX(case_ref) AS n FROM support_cases
      UNION ALL SELECT seq FROM sqlite_sequence WHERE name = 'support_cases'
      UNION ALL SELECT MAX(CAST(target_id AS INTEGER)) FROM admin_audit WHERE action = 'case.create')`).first<{ n: number | null }>();
    const id = (top?.n ?? 0) + 1;
    return {
      statements: [
        actorGuard(env.DB, session),
        env.DB.prepare(`INSERT INTO support_cases (case_ref, category, status, summary, account_uid, group_id, opened_by, created_at, updated_at) VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?)`)
          .bind(id, category, summary, uid, groupId, session.adminId, now, now),
        env.DB.prepare(`INSERT INTO support_case_events (case_ref, ts, admin_id, kind, note) VALUES (?, ?, ?, 'opened', NULL)`).bind(id, now, session.adminId),
      ],
      entry: { adminId: session.adminId, role: session.role, action: 'case.create', targetType: 'case', targetId: String(id), after: { category }, requestId },
      result: { ref: `MS-${id}`, id },
    };
  });
}

export async function listCases(env: AdminEnv, url: URL) {
  const status = url.searchParams.get('status') ?? 'open';
  if (status !== 'all' && !(CASE_STATUSES as readonly string[]).includes(status)) throw bad('Invalid status.');
  const stmt = status === 'all'
    ? env.DB.prepare('SELECT * FROM support_cases ORDER BY updated_at DESC LIMIT 50')
    : env.DB.prepare('SELECT * FROM support_cases WHERE status = ? ORDER BY updated_at DESC LIMIT 50').bind(status);
  return { cases: (await stmt.all<CaseRow>()).results.map(shape) };
}

export async function getCase(env: AdminEnv, url: URL) {
  const id = caseRef(url.searchParams.get('id'));
  const c = await env.DB.prepare('SELECT * FROM support_cases WHERE case_ref = ?').bind(id).first<CaseRow>();
  if (!c) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  const ev = await env.DB.prepare('SELECT ts, admin_id, kind, note FROM support_case_events WHERE case_ref = ? ORDER BY id LIMIT 200').bind(id)
    .all<{ ts: number; admin_id: string; kind: string; note: string | null }>();
  return { case: shape(c), events: ev.results.map((e) => ({ at: e.ts, by: e.admin_id, kind: e.kind, note: e.note })) };
}

export async function addNote(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const id = caseRef(body.id);
  const note = text(body.note, 280, 'Note');
  const c = await env.DB.prepare('SELECT status FROM support_cases WHERE case_ref = ?').bind(id).first<{ status: Status }>();
  if (!c) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  if (c.status === 'closed') throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'The case is closed.');
  // The note text lives only on the case; the audit row records that a note was added.
  return commitWithAudit(env.DB, now, async () => ({
    statements: [
      actorGuard(env.DB, session),
      env.DB.prepare(`INSERT INTO support_case_events (case_ref, ts, admin_id, kind, note) VALUES (?, ?, ?, 'note', ?)`).bind(id, now, session.adminId, note),
      env.DB.prepare('UPDATE support_cases SET updated_at = ? WHERE case_ref = ?').bind(now, id),
    ],
    entry: { adminId: session.adminId, role: session.role, action: 'case.note', targetType: 'case', targetId: String(id), requestId },
    result: { id },
  }));
}

export async function setStatus(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const id = caseRef(body.id);
  const status = body.status;
  if (typeof status !== 'string' || !(CASE_STATUSES as readonly string[]).includes(status)) throw bad('Invalid status.');
  return commitWithAudit(env.DB, now, async () => {
    // Read on every attempt, so a retry after a concurrent change records the status it actually replaced.
    const c = await env.DB.prepare('SELECT status FROM support_cases WHERE case_ref = ?').bind(id).first<{ status: Status }>();
    if (!c) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
    const change = c.status === status ? [] : [
      // Optimistic: aborts (NULL status) if the status changed since the read above.
      env.DB.prepare('UPDATE support_cases SET status = CASE WHEN status = ?5 THEN ?1 ELSE NULL END, updated_at = ?2, closed_at = ?3 WHERE case_ref = ?4')
        .bind(status, now, status === 'closed' ? now : null, id, c.status),
      env.DB.prepare(`INSERT INTO support_case_events (case_ref, ts, admin_id, kind, note) VALUES (?, ?, ?, 'status', ?)`).bind(id, now, session.adminId, `${c.status} -> ${status}`),
    ];
    return {
      statements: [actorGuard(env.DB, session), ...change],
      entry: { adminId: session.adminId, role: session.role, action: 'case.status', targetType: 'case', targetId: String(id), before: { status: c.status }, after: { status }, requestId },
      result: { id, status },
    };
  });
}
