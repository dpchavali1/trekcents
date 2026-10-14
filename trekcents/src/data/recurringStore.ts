// Recurring templates (roadmap G): last server copy + account-scoped pending overlay, like categoryStore.
import type { RecurringDoc } from '../domain/schema';
import type { SqlExecutor } from './sql';

export async function upsertRecurring(ex: SqlExecutor, groupId: string, doc: RecurringDoc) {
  await ex.runAsync(`INSERT INTO recurring (group_id, recurring_id, server_json, server_revision) VALUES (?, ?, ?, ?)
    ON CONFLICT (group_id, recurring_id) DO UPDATE SET server_json = excluded.server_json, server_revision = excluded.server_revision
    WHERE excluded.server_revision > recurring.server_revision`, [groupId, doc.recurringId, JSON.stringify(doc), doc.revision]);
}
export async function writeRecurringOverlay(ex: SqlExecutor, uid: string, groupId: string, doc: RecurringDoc) {
  await ex.runAsync(`INSERT INTO recurring_local (uid, group_id, recurring_id, local_json) VALUES (?, ?, ?, ?)
    ON CONFLICT (uid, group_id, recurring_id) DO UPDATE SET local_json = excluded.local_json`, [uid, groupId, doc.recurringId, JSON.stringify(doc)]);
}
export async function clearRecurringOverlay(ex: SqlExecutor, uid: string, groupId: string, recurringId: string) {
  await ex.runAsync(`DELETE FROM recurring_local WHERE uid = ? AND group_id = ? AND recurring_id = ? AND NOT EXISTS (
    SELECT 1 FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = 'recurring' AND entity_id = ? AND state != 'SYNCED')`, [uid, groupId, recurringId, uid, groupId, recurringId]);
}
export async function serverRecurringRevision(ex: SqlExecutor, groupId: string, recurringId: string): Promise<number | null> {
  const r = await ex.getFirstAsync<{ server_revision: number }>('SELECT server_revision FROM recurring WHERE group_id = ? AND recurring_id = ?', [groupId, recurringId]);
  return r?.server_revision ?? null;
}
// Archived templates included; callers filter.
export async function readRecurring(ex: SqlExecutor, uid: string | null, groupId: string): Promise<RecurringDoc[]> {
  const byId = new Map<string, RecurringDoc>();
  for (const r of await ex.getAllAsync<{ recurring_id: string; server_json: string }>('SELECT recurring_id, server_json FROM recurring WHERE group_id = ?', [groupId])) byId.set(r.recurring_id, JSON.parse(r.server_json));
  if (uid) for (const r of await ex.getAllAsync<{ recurring_id: string; local_json: string }>('SELECT recurring_id, local_json FROM recurring_local WHERE uid = ? AND group_id = ?', [uid, groupId])) byId.set(r.recurring_id, JSON.parse(r.local_json));
  return [...byId.values()].sort((a, b) => a.description.localeCompare(b.description) || a.recurringId.localeCompare(b.recurringId));
}
