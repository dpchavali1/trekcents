// Per-group change-feed position (docs/CLOUDFLARE_PLAN.md 2.7), kept in sync_state so a wipe clears it.
import type { SqlDb } from './sql';
import type { CursorStore } from './poller';

const key = (groupId: string) => `cursor:${groupId}`;

export function createCursorStore(db: SqlDb): CursorStore {
  return {
    async get(groupId) {
      const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key(groupId)]);
      const n = r ? Number(r.value) : 0;
      return Number.isFinite(n) ? n : 0;
    },
    async set(groupId, seq) {
      await db.runAsync(
        'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [key(groupId), String(seq)],
      );
    },
  };
}

// Last member count seen per group. observe() returns how many people joined since then; the first sighting
// of a group (just created, or just joined by this phone) is a baseline, not a join.
export function createMemberWatch(db: SqlDb) {
  const key = (groupId: string) => `members:${groupId}`;
  return {
    async observe(groupId: string, count: number): Promise<number> {
      const r = await db.getFirstAsync<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key(groupId)]);
      await db.runAsync(
        'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        [key(groupId), String(count)],
      );
      const prev = r ? Number(r.value) : NaN;
      return Number.isFinite(prev) && count > prev ? count - prev : 0;
    },
  };
}
