import type { AdminEnv } from './env';

// Aggregate operational metrics (ADR-005 8, docs/ADMIN_V2_PLAN.md): counts of ids and rows only. Never read doc_json, names, emails or amounts.
const DAY = 86_400_000;
export const dayStart = (ms: number) => Math.floor(ms / DAY) * DAY;

const count = async (db: D1Database, sql: string, ...bind: unknown[]) => (await db.prepare(sql).bind(...bind).first<{ n: number }>())?.n ?? 0;

// Live means the group row still exists: `access` keeps rows for deleted groups, and `devices` counts every reinstall, so neither is a user count.
const LIVE_ACCESS = 'FROM access a JOIN groups g ON g.group_id = a.group_id WHERE a.revoked_at IS NULL AND a.left_at IS NULL';

/** Point-in-time figures, stored for the current day and overwritten on each run. */
export async function snapshotMetrics(db: D1Database, now: number): Promise<Record<string, number>> {
  const d7 = now - 7 * DAY, d30 = now - 30 * DAY;
  const [users, groups, active7, active30, expenses, identities, locked, pushTokens, openSettlements, pendingRequests] = await Promise.all([
    count(db, `SELECT COUNT(DISTINCT a.uid) AS n ${LIVE_ACCESS}`),
    count(db, 'SELECT COUNT(*) AS n FROM groups'),
    count(db, 'SELECT COUNT(DISTINCT group_id) AS n FROM operations WHERE completed_at >= ? AND group_id IN (SELECT group_id FROM groups)', d7),
    count(db, 'SELECT COUNT(DISTINCT group_id) AS n FROM operations WHERE completed_at >= ? AND group_id IN (SELECT group_id FROM groups)', d30),
    count(db, 'SELECT COUNT(*) AS n FROM expenses WHERE deleted_at IS NULL AND group_id IN (SELECT group_id FROM groups)'),
    count(db, 'SELECT COUNT(*) AS n FROM web_identities WHERE disabled_at IS NULL'),
    count(db, 'SELECT COUNT(*) AS n FROM account_locks'),
    count(db, 'SELECT COUNT(*) AS n FROM push_tokens'),
    count(db, "SELECT COUNT(*) AS n FROM settlement_requests WHERE status = 'OPEN'"),
    count(db, "SELECT COUNT(*) AS n FROM change_requests WHERE status = 'pending'"),
  ]);
  const orphanAccess = await count(db, 'SELECT COUNT(*) AS n FROM access WHERE group_id NOT IN (SELECT group_id FROM groups)');
  const [wau, mau] = await Promise.all([
    count(db, 'SELECT COUNT(DISTINCT uid) AS n FROM operations WHERE completed_at >= ? AND group_id IN (SELECT group_id FROM groups)', d7),
    count(db, 'SELECT COUNT(DISTINCT uid) AS n FROM operations WHERE completed_at >= ? AND group_id IN (SELECT group_id FROM groups)', d30),
  ]);
  return {
    users_with_access: users, groups_live: groups, groups_active_7d: active7, groups_active_30d: active30, expenses_live: expenses,
    identities_active: identities, accounts_locked: locked, push_tokens: pushTokens, settlements_open: openSettlements,
    change_requests_pending: pendingRequests, users_active_7d: wau, users_active_30d: mau, access_rows_orphaned: orphanAccess,
  };
}

/** Things that happened inside one complete UTC day, derived from created_at columns, so they can be backfilled. */
export async function eventMetrics(db: D1Database, day: number): Promise<Record<string, number>> {
  const lo = day, hi = day + DAY;
  const between = (table: string, col: string, extra = '') => count(db, `SELECT COUNT(*) AS n FROM ${table} WHERE ${col} >= ?1 AND ${col} < ?2${extra}`, lo, hi);
  const [groups, expenses, identities, googleIdentities, invites, receipts, settlements, requests, active] = await Promise.all([
    between('groups', 'created_at'),
    between('expenses', 'created_at', ' AND group_id IN (SELECT group_id FROM groups)'),
    between('web_identities', 'created_at'),
    between('web_identities', 'created_at', " AND provider = 'google'"),
    between('invites', 'created_at'),
    between('receipts', 'created_at'),
    between('settlement_requests', 'created_at'),
    between('change_requests', 'created_at'),
    count(db, 'SELECT COUNT(DISTINCT uid) AS n FROM operations WHERE completed_at >= ?1 AND completed_at < ?2 AND group_id IN (SELECT group_id FROM groups)', lo, hi),
  ]);
  return {
    groups_created: groups, expenses_created: expenses, identities_created: identities, identities_created_google: googleIdentities,
    invites_created: invites, receipts_created: receipts, settlements_created: settlements, change_requests_created: requests, users_active_1d: active,
  };
}

async function writeMetrics(db: D1Database, day: number, values: Record<string, number>) {
  const stmts = Object.entries(values).map(([metric, value]) => db.prepare('INSERT INTO metrics_daily (metric, day, value) VALUES (?1, ?2, ?3) ON CONFLICT (metric, day) DO UPDATE SET value = excluded.value').bind(metric, day, value));
  if (stmts.length) await db.batch(stmts);
}

/** Daily cron: today's snapshot, yesterday's events, and a one-off backfill of event history on the first run. */
export async function collectDailyMetrics(env: AdminEnv, now: number) {
  const db = env.DB;
  const today = dayStart(now);
  const hadHistory = (await count(db, 'SELECT COUNT(*) AS n FROM metrics_daily')) > 0;
  let backfilled = 0;
  if (!hadHistory) {
    const first = await db.prepare('SELECT MIN(created_at) AS at FROM groups').first<{ at: number | null }>();
    const from = dayStart(first?.at ?? today - DAY);
    for (let d = from; d < today; d += DAY) { await writeMetrics(db, d, await eventMetrics(db, d)); backfilled++; }
  } else {
    await writeMetrics(db, today - DAY, await eventMetrics(db, today - DAY));
  }
  const snap = await snapshotMetrics(db, now);
  await writeMetrics(db, today, snap);
  return { snapshotMetrics: Object.keys(snap).length, backfilledDays: backfilled };
}

/** Runs a cron job and records its outcome in job_runs (counts only). A failure is recorded and then rethrown. */
export async function recordJob<T extends object>(env: AdminEnv, job: string, run: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const t0 = now();
  const log = (ok: number, detail: object) => env.DB.prepare('INSERT INTO job_runs (job, started_at, duration_ms, ok, detail) VALUES (?1, ?2, ?3, ?4, ?5)').bind(job, t0, Math.max(0, now() - t0), ok, JSON.stringify(detail)).run();
  try {
    const out = await run();
    await log(1, out);
    return out;
  } catch (e) {
    await log(0, { error: e instanceof Error ? e.name : 'Error' }); // class name only: messages can carry content
    throw e;
  }
}

export async function timeseries(env: AdminEnv, metric: string, days: number, now: number, complete = false) {
  const until = dayStart(now) + (complete ? 0 : DAY);
  const since = until - days * DAY;
  const { results } = await env.DB.prepare('SELECT day, value FROM metrics_daily WHERE metric = ?1 AND day >= ?2 AND day < ?3 ORDER BY day').bind(metric, since, until).all<{ day: number; value: number }>();
  return { metric, days, points: results };
}

export async function overview(env: AdminEnv, now: number) {
  const today = dayStart(now);
  const { results } = await env.DB.prepare('SELECT metric, day, value FROM metrics_daily WHERE day >= ?1 ORDER BY day').bind(today - 14 * DAY).all<{ metric: string; day: number; value: number }>();
  const latest: Record<string, number> = {}, spark: Record<string, number[]> = {};
  for (const r of results) { latest[r.metric] = r.value; (spark[r.metric] ??= []).push(r.value); }
  return { generatedAt: now, latest, spark };
}

export async function recentJobs(env: AdminEnv, limit = 50) {
  const { results } = await env.DB.prepare('SELECT job, started_at, duration_ms, ok, detail FROM job_runs ORDER BY id DESC LIMIT ?').bind(limit).all<{ job: string; started_at: number; duration_ms: number; ok: number; detail: string }>();
  return { jobs: results.map((r) => ({ job: r.job, startedAt: r.started_at, durationMs: r.duration_ms, ok: !!r.ok, detail: JSON.parse(r.detail) as unknown })) };
}
