// Last server copy + account-scoped pending overlay, just like participants.
import { builtInCategories, type Category } from '../domain/categories';
import type { CategoryDoc, CategoryOverrideDoc } from '../domain/schema';
import type { SqlExecutor } from './sql';
export type CategoryEntity = 'category' | 'categoryOverride';
export type CategorySettingDoc = CategoryDoc | CategoryOverrideDoc;
const idOf = (type: CategoryEntity, doc: CategorySettingDoc) => type === 'category' ? (doc as CategoryDoc).categoryId : (doc as CategoryOverrideDoc).overrideId;
export async function upsertCategorySetting(ex: SqlExecutor, groupId: string, type: CategoryEntity, doc: CategorySettingDoc) {
  await ex.runAsync(`INSERT INTO category_settings (group_id, entity_type, entity_id, server_json, server_revision) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (group_id, entity_type, entity_id) DO UPDATE SET server_json = excluded.server_json, server_revision = excluded.server_revision
    WHERE excluded.server_revision > category_settings.server_revision`, [groupId, type, idOf(type, doc), JSON.stringify(doc), doc.revision]);
}
export async function writeCategoryOverlay(ex: SqlExecutor, uid: string, groupId: string, type: CategoryEntity, doc: CategorySettingDoc) {
  await ex.runAsync(`INSERT INTO category_local (uid, group_id, entity_type, entity_id, local_json) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (uid, group_id, entity_type, entity_id) DO UPDATE SET local_json = excluded.local_json`, [uid, groupId, type, idOf(type, doc), JSON.stringify(doc)]);
}
export async function clearCategoryOverlay(ex: SqlExecutor, uid: string, groupId: string, type: CategoryEntity, entityId: string) {
  await ex.runAsync(`DELETE FROM category_local WHERE uid = ? AND group_id = ? AND entity_type = ? AND entity_id = ? AND NOT EXISTS (
    SELECT 1 FROM sync_outbox WHERE uid = ? AND group_id = ? AND entity_type = ? AND entity_id = ? AND state != 'SYNCED')`, [uid, groupId, type, entityId, uid, groupId, type, entityId]);
}
export async function readCategorySettings<T extends CategorySettingDoc>(ex: SqlExecutor, uid: string | null, groupId: string, type: CategoryEntity): Promise<T[]> {
  const byId = new Map<string, T>();
  for (const r of await ex.getAllAsync<{ entity_id: string; server_json: string }>('SELECT entity_id, server_json FROM category_settings WHERE group_id = ? AND entity_type = ?', [groupId, type])) byId.set(r.entity_id, JSON.parse(r.server_json));
  if (uid) for (const r of await ex.getAllAsync<{ entity_id: string; local_json: string }>('SELECT entity_id, local_json FROM category_local WHERE uid = ? AND group_id = ? AND entity_type = ?', [uid, groupId, type])) byId.set(r.entity_id, JSON.parse(r.local_json));
  return [...byId.values()];
}
export async function readCategories(ex: SqlExecutor, uid: string | null, groupId: string): Promise<Category[]> {
  const custom = (await readCategorySettings<CategoryDoc>(ex, uid, groupId, 'category')).map((c) => ({ ...c, archived: c.archivedAt != null }));
  return [...builtInCategories().filter((c) => c.categoryId !== 'other'), ...custom.sort((a, b) => a.label.localeCompare(b.label) || a.categoryId.localeCompare(b.categoryId)), builtInCategories().find((c) => c.categoryId === 'other')!];
}
