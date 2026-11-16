import { commandError } from '../errors';
import type { AdminEnv } from './env';
import { dayStart } from './metrics';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const COHORTS = 8;
const PAGE = 50;

/** Retention by first-seen week: of the devices that first appeared in a week, how many did something in a live group in week 0, 1, 2... Counts only, no uids leave the query. */
export async function retentionCohorts(env: AdminEnv, now: number) {
  const start = dayStart(now) + DAY - COHORTS * WEEK;
  const [sizes, active] = await Promise.all([
    env.DB.prepare('SELECT CAST((created_at - ?1) / ?2 AS INTEGER) AS cohort, COUNT(DISTINCT uid) AS n FROM devices WHERE created_at >= ?1 GROUP BY cohort').bind(start, WEEK).all<{ cohort: number; n: number }>(),
    env.DB.prepare(
      `SELECT CAST((d.created_at - ?1) / ?2 AS INTEGER) AS cohort, CAST((o.completed_at - ?1) / ?2 AS INTEGER) AS wk, COUNT(DISTINCT d.uid) AS n
       FROM devices d JOIN operations o ON o.uid = d.uid
       WHERE d.created_at >= ?1 AND o.completed_at >= d.created_at AND o.group_id IN (SELECT group_id FROM groups)
       GROUP BY cohort, wk`,
    ).bind(start, WEEK).all<{ cohort: number; wk: number; n: number }>(),
  ]);
  const cohorts = Array.from({ length: COHORTS }, (_, c) => ({
    weekStart: start + c * WEEK,
    size: sizes.results.find((s) => s.cohort === c)?.n ?? 0,
    // retained[k] = devices active k weeks after their first-seen week; only weeks that have already started are filled.
    retained: Array.from({ length: COHORTS - c }, (_, k) => active.results.find((a) => a.cohort === c && a.wk === c + k)?.n ?? 0),
  }));
  return { cohorts };
}

/** Counts only the denials recorded by the admin Google login flow. Access edge denials live in Cloudflare. */
export async function deniedAdminLogins(env: AdminEnv, now: number) {
  const row = await env.DB.prepare(
    `SELECT COUNT(CASE WHEN ts >= ?1 THEN 1 END) AS last24h, COUNT(*) AS last7d
     FROM admin_audit WHERE action = 'auth.login_denied' AND ts >= ?2 AND ts <= ?3`,
  ).bind(now - DAY, now - WEEK, now).first<{ last24h: number; last7d: number }>();
  return { last24h: row?.last24h ?? 0, last7d: row?.last7d ?? 0 };
}

const ACTION = /^[a-z0-9_.-]{1,64}$/;
const ADMIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Newest first. Filters are exact matches bound as parameters. before_json and after_json stay out: this view shows who did what to which id, never the detail. */
export async function auditLog(env: AdminEnv, url: URL) {
  const action = url.searchParams.get('action') || null;
  const admin = url.searchParams.get('admin') || null;
  if (action && !ACTION.test(action)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid action.');
  if (admin && !ADMIN_ID.test(admin)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid admin id.');
  const page = Math.max(0, Math.min(1000, Number(url.searchParams.get('page')) || 0));
  const { results } = await env.DB.prepare(
    `SELECT id, ts, admin_id, role, action, target_type, target_id, reason_code FROM admin_audit
     WHERE (?1 IS NULL OR action = ?1) AND (?2 IS NULL OR admin_id = ?2) ORDER BY id DESC LIMIT ?3 OFFSET ?4`,
  ).bind(action, admin, PAGE + 1, page * PAGE).all<{ id: number; ts: number; admin_id: string | null; role: string | null; action: string; target_type: string | null; target_id: string | null; reason_code: string | null }>();
  return {
    page, pageSize: PAGE, hasMore: results.length > PAGE,
    rows: results.slice(0, PAGE).map((r) => ({ id: r.id, at: r.ts, adminId: r.admin_id, role: r.role, action: r.action, targetType: r.target_type, targetId: r.target_id, reasonCode: r.reason_code })),
  };
}

export async function lockedAccounts(env: AdminEnv) {
  const { results } = await env.DB.prepare('SELECT uid, locked_at, locked_by, reason_code FROM account_locks ORDER BY locked_at DESC LIMIT 100').all<{ uid: string; locked_at: number; locked_by: string | null; reason_code: string | null }>();
  return { locks: results.map((r) => ({ uid: r.uid, at: r.locked_at, by: r.locked_by, reasonCode: r.reason_code })) };
}
