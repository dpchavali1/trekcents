import type { SqlDb } from './sql';

// Every table that holds trip data. Keep in step with the migrations in db.ts.
const TABLES = ['sync_outbox', 'request_results', 'receipt_local', 'receipts', 'category_local', 'category_settings', 'recurring_local', 'recurring', 'participant_local',
  'expenses', 'participants', 'memberships', 'sync_state', 'groups'] as const;

// "Delete all data on this phone": every trip, queued change and cached record.
// Language and app-lock settings are kept. Receipt files are swept by the caller.
export async function wipeAllData(db: SqlDb): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const table of TABLES) await txn.runAsync(`DELETE FROM ${table}`, []);
  });
}
