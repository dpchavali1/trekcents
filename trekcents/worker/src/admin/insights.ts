import type { AdminEnv } from './env';

const PAGE = 50;

interface Row { group_id: string; created_at: number; currency_code: string; members: number; participants: number; expenses: number; last_activity: number | null; deletion: string | null }

/** Paged group directory: ids, counts and timestamps only (ADR-005 8). No names, descriptions or participant names. Sort is fixed to a whitelist so nothing from the query reaches the SQL text. */
export async function groupDirectory(env: AdminEnv, url: URL) {
  const sort = url.searchParams.get('sort') === 'activity' ? 'last_activity' : 'g.created_at';
  const page = Math.max(0, Math.min(1000, Number(url.searchParams.get('page')) || 0));
  const { results } = await env.DB.prepare(
    `SELECT g.group_id, g.created_at, g.currency_code,
       (SELECT COUNT(*) FROM access a WHERE a.group_id = g.group_id AND a.revoked_at IS NULL AND a.left_at IS NULL) AS members,
       (SELECT COUNT(*) FROM participants p WHERE p.group_id = g.group_id AND p.is_active = 1) AS participants,
       (SELECT COUNT(*) FROM expenses e WHERE e.group_id = g.group_id AND e.deleted_at IS NULL) AS expenses,
       (SELECT MAX(o.completed_at) FROM operations o WHERE o.group_id = g.group_id) AS last_activity,
       (SELECT d.status FROM group_deletions d WHERE d.group_id = g.group_id) AS deletion
     FROM groups g ORDER BY ${sort} DESC, g.group_id LIMIT ?1 OFFSET ?2`,
  ).bind(PAGE + 1, page * PAGE).all<Row>();
  return {
    page, pageSize: PAGE, hasMore: results.length > PAGE,
    groups: results.slice(0, PAGE).map((r) => ({
      groupId: r.group_id, createdAt: r.created_at, currency: r.currency_code, members: r.members, participants: r.participants,
      expenses: r.expenses, lastActivityAt: r.last_activity, deletion: r.deletion,
    })),
  };
}
