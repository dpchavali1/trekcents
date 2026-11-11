// Every table that holds a group's data, keyed by group_id. Shared by the admin dry-run (counts) and the deletion
// executor so the preview can never describe a different set than the one that is deleted. A test fails if a migration
// adds a table with a group_id column that is not listed here.
export const GROUP_TABLES = [
  'access', 'audit', 'categories', 'category_overrides', 'change_requests', 'changes', 'expenses', 'guest_links', 'invites', 'legacy_map',
  'operations', 'participants', 'receipts', 'recurring', 'settlement_requests',
] as const;

const VOTES = 'SELECT request_id FROM change_requests WHERE group_id = ?1';

/** Row counts per table, the dry-run of a deletion. */
export async function groupDataCounts(db: D1Database, groupId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const rows = await db.batch([
    ...GROUP_TABLES.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE group_id = ?1`).bind(groupId)),
    db.prepare(`SELECT COUNT(*) AS n FROM change_request_votes WHERE request_id IN (${VOTES})`).bind(groupId),
    db.prepare('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?1').bind(groupId),
  ]);
  const names = [...GROUP_TABLES, 'change_request_votes', 'groups'];
  rows.forEach((r, i) => { out[names[i]] = (r.results[0] as { n: number }).n; });
  return out;
}

// Rows whose group is gone. Votes are orphaned when their request is gone or belongs to a group that is gone.
const ORPHAN = 'group_id NOT IN (SELECT group_id FROM groups)';
const ORPHAN_VOTE = 'request_id NOT IN (SELECT request_id FROM change_requests WHERE group_id IN (SELECT group_id FROM groups))';

/** Per-table counts of rows left behind by groups that no longer exist (only tables with any). */
export async function orphanGroupCounts(db: D1Database): Promise<Record<string, number>> {
  const rows = await db.batch([
    ...GROUP_TABLES.map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${ORPHAN}`)),
    db.prepare(`SELECT COUNT(*) AS n FROM change_request_votes WHERE ${ORPHAN_VOTE}`),
  ]);
  const names = [...GROUP_TABLES, 'change_request_votes'];
  const out: Record<string, number> = {};
  rows.forEach((r, i) => { const n = (r.results[0] as { n: number }).n; if (n) out[names[i]] = n; });
  return out;
}

/** Statements that delete every orphaned row (votes first, as in deleteGroupRows). Run them in one batch. A group created
 *  concurrently is not at risk: creation inserts its groups row in the same batch as its other rows. */
export const deleteOrphanStmts = (db: D1Database): D1PreparedStatement[] => [
  db.prepare(`DELETE FROM change_request_votes WHERE ${ORPHAN_VOTE}`),
  ...GROUP_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE ${ORPHAN}`)),
];

/** Deletes every row of the group in one atomic batch (votes first: they are found through change_requests). `guards` run
 *  first in that batch and abort it by failing a constraint, so a precondition checked earlier is re-checked atomically. */
export async function deleteGroupRows(db: D1Database, groupId: string, guards: D1PreparedStatement[] = []): Promise<void> {
  await db.batch([
    ...guards,
    db.prepare(`DELETE FROM change_request_votes WHERE request_id IN (${VOTES})`).bind(groupId),
    ...GROUP_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE group_id = ?1`).bind(groupId)),
    db.prepare('DELETE FROM groups WHERE group_id = ?1').bind(groupId),
  ]);
}
