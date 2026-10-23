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
