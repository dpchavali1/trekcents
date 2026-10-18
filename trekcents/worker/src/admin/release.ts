import { featuresOff, serverAccepts } from '../config';
import type { AdminEnv } from './env';
import { adminEnvName } from './env';

// Client feature names the console knows to list. A feature in FEATURES_ON/OFF but not here is still shown, under "other".
const KNOWN = ['advancedSplits', 'recurringExpenses', 'settlementRequests', 'multiplePayers', 'smartShare', 'multiTransaction'];

const listOf = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Read-only view of the kill switch and server-acceptance flags. Changing them is a deploy (ADR-005 10), never a console action. */
export function featureOverview(env: AdminEnv) {
  const flags = { FEATURES_ON: env.FEATURES_ON, FEATURES_OFF: env.FEATURES_OFF };
  const off = new Set(featuresOff(flags));
  const named = new Set([...KNOWN, ...listOf(env.FEATURES_ON), ...listOf(env.FEATURES_OFF)]);
  return {
    environment: adminEnvName(env),
    note: 'Display only. Change these in wrangler.toml and deploy; the clients treat the kill switch as off-only.',
    features: [...named].sort().map((name) => ({ name, serverAccepts: serverAccepts(flags, name), killed: off.has(name) })),
  };
}

/** Applied D1 migrations, from wrangler's own bookkeeping table. Names and times only. */
export async function migrationStatus(env: AdminEnv) {
  try {
    const { results } = await env.DB.prepare('SELECT name, applied_at FROM d1_migrations ORDER BY id').all<{ name: string; applied_at: string }>();
    return { environment: adminEnvName(env), available: true, count: results.length, latest: results.at(-1)?.name ?? null, applied: results.map((r) => ({ name: r.name, appliedAt: r.applied_at })) };
  } catch {
    // No table (a database not managed by wrangler migrations, or a test database).
    return { environment: adminEnvName(env), available: false, count: 0, latest: null, applied: [] };
  }
}
