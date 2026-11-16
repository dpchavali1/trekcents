import { sha256Hex } from '../crypto';
import { orphanGroupCounts } from '../groupData';
import type { AdminEnv } from './env';
import { GENESIS_HASH } from './audit';
import { dayStart, recentJobs } from './metrics';
import { healthSnapshot } from './health';

const DAY = 86_400_000;
const VERIFY_CAP = 20_000;
const CHUNK = 500;

interface AuditRow {
  id: number; ts: number; admin_id: string | null; role: string | null; action: string; target_type: string | null; target_id: string | null;
  reason_code: string | null; reason_text: string | null; before_json: string | null; after_json: string | null; request_id: string | null; prev_hash: string; row_hash: string;
}

const rowHashInput = (r: AuditRow) => JSON.stringify([r.prev_hash, r.ts, r.admin_id, r.role, r.action, r.target_type, r.target_id, r.reason_code, r.reason_text, r.before_json, r.after_json, r.request_id]);

/**
 * Re-computes the audit hash chain. Retention deletes the oldest rows, so the chain is checked from the first row that still exists
 * (its prev_hash is taken as given) to the tail. The latest checkpoint (written by the daily cron) additionally pins the tail: if the row
 * it names is gone or its hash changed, rows were removed or rewritten after the checkpoint.
 */
export async function verifyAuditChain(env: AdminEnv) {
  const db = env.DB;
  let after = 0, prev: string | null = null, checked = 0, firstBad: number | null = null, firstId: number | null = null, tail: string = GENESIS_HASH;
  while (checked < VERIFY_CAP && firstBad === null) {
    const { results } = await db.prepare('SELECT * FROM admin_audit WHERE id > ? ORDER BY id LIMIT ?').bind(after, CHUNK).all<AuditRow>();
    if (results.length === 0) break;
    for (const r of results) {
      if (firstId === null) firstId = r.id;
      if ((prev !== null && r.prev_hash !== prev) || r.row_hash !== await sha256Hex(rowHashInput(r))) { firstBad = r.id; break; }
      prev = tail = r.row_hash; after = r.id; checked++;
    }
  }
  const cp = await db.prepare("SELECT detail FROM job_runs WHERE job = 'admin.audit-checkpoint' AND ok = 1 ORDER BY id DESC LIMIT 1").first<{ detail: string }>();
  let checkpoint: { lastId: number; ok: boolean } | null = null;
  if (cp) {
    const d = JSON.parse(cp.detail) as { lastId: number | null; tailHash: string | null };
    if (d.lastId !== null && d.tailHash) {
      const row = await db.prepare('SELECT row_hash FROM admin_audit WHERE id = ?').bind(d.lastId).first<{ row_hash: string }>();
      checkpoint = { lastId: d.lastId, ok: row?.row_hash === d.tailHash };
    }
  }
  return { ok: firstBad === null && (checkpoint?.ok ?? true), rowsChecked: checked, firstId, firstBadId: firstBad, truncated: checked >= VERIFY_CAP, checkpoint };
}

/** Daily: pin the current tail so later tampering with recent rows is detectable. Counts and a hash only. */
export async function auditCheckpoint(env: AdminEnv) {
  const tail = await env.DB.prepare('SELECT id, row_hash FROM admin_audit ORDER BY id DESC LIMIT 1').first<{ id: number; row_hash: string }>();
  return { lastId: tail?.id ?? null, tailHash: tail?.row_hash ?? null };
}

export interface Alert { id: string; severity: 'critical' | 'warning' | 'info'; title: string; detail: string }

/** Threshold rules over data the dashboard already shows. Nothing is sent anywhere: the dashboard and /ops/alerts surface them. */
export async function evaluateAlerts(env: AdminEnv, now: number): Promise<{ alerts: Alert[]; evaluatedAt: number }> {
  const alerts: Alert[] = [];
  const [{ jobs }, health] = await Promise.all([recentJobs(env, 100), healthSnapshot(env, now)]);
  for (const name of ['admin.purge', 'admin.metrics', 'admin.audit-checkpoint']) {
    const runs = jobs.filter((j) => j.job === name);
    const last = runs[0];
    if (!last) alerts.push({ id: `job-missing:${name}`, severity: 'warning', title: `${name} has not run`, detail: 'No run recorded yet. The daily cron runs at 03:37 UTC.' });
    else if (!last.ok) alerts.push({ id: `job-failed:${name}`, severity: 'critical', title: `${name} failed`, detail: `Last run failed (${JSON.stringify(last.detail)}).` });
    else if (now - last.startedAt > 36 * 3_600_000) alerts.push({ id: `job-stale:${name}`, severity: 'warning', title: `${name} is overdue`, detail: `Last ran ${Math.floor((now - last.startedAt) / DAY)} days ago.` });
  }
  if (!health.database.ok) alerts.push({ id: 'db-down', severity: 'critical', title: 'Database check failed', detail: 'The ping query did not succeed.' });
  else if (health.database.pingMs > 500) alerts.push({ id: 'db-slow', severity: 'warning', title: 'Database is slow', detail: `Ping took ${health.database.pingMs} ms.` });
  const failedReceipts = Object.entries(health.receipts).filter(([k]) => /fail|error/i.test(k)).reduce((n, [, v]) => n + v, 0);
  if (failedReceipts > 0) alerts.push({ id: 'receipts-failed', severity: 'warning', title: 'Receipt processing failures', detail: `${failedReceipts} receipts are in a failed state.` });
  if (health.cleanup.expiredAuthFlows > 1000) alerts.push({ id: 'auth-flows-backlog', severity: 'warning', title: 'Expired sign-in flows are piling up', detail: `${health.cleanup.expiredAuthFlows} rows; the consumer cleanup job may not be running.` });
  const orphan = Object.values(await orphanGroupCounts(env.DB)).reduce((a, b) => a + b, 0);
  if (orphan > 0) alerts.push({ id: 'orphan-rows', severity: 'info', title: 'Orphaned group data', detail: `${orphan} rows belong to groups that no longer exist. Clean them up under Operations → Housekeeping.` });
  const locked = (await env.DB.prepare('SELECT COUNT(*) AS n FROM account_locks').first<{ n: number }>())?.n ?? 0;
  if (locked > 0) alerts.push({ id: 'accounts-locked', severity: 'info', title: 'Locked accounts', detail: `${locked} accounts are currently locked.` });
  const order = { critical: 0, warning: 1, info: 2 } as const;
  return { alerts: alerts.sort((a, b) => order[a.severity] - order[b.severity]), evaluatedAt: now };
}

/** Aggregate metrics as CSV: day, then one column per metric. Counts only, so there is nothing to escape beyond the header names the caller already validated. */
export async function metricsCsv(env: AdminEnv, metrics: string[], days: number, now: number): Promise<string> {
  const since = dayStart(now) - (days - 1) * DAY;
  const marks = metrics.map((_, i) => `?${i + 2}`).join(',');
  const { results } = await env.DB.prepare(`SELECT metric, day, value FROM metrics_daily WHERE day >= ?1 AND metric IN (${marks}) ORDER BY day`).bind(since, ...metrics).all<{ metric: string; day: number; value: number }>();
  const byDay = new Map<number, Record<string, number>>();
  for (const r of results) byDay.set(r.day, { ...byDay.get(r.day), [r.metric]: r.value });
  const lines = ['date,' + metrics.join(',')];
  for (const [day, vals] of [...byDay].sort((a, b) => a[0] - b[0])) lines.push([new Date(day).toISOString().slice(0, 10), ...metrics.map((m) => vals[m] ?? '')].join(','));
  return lines.join('\n') + '\n';
}
