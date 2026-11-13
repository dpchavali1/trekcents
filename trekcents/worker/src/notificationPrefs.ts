// Per-account push choices (Settings > Notifications). Stored in notification_prefs (migration 0026), one row per
// account only while something is off; sendPush (push.ts) drops a recipient whose topic is off.
import { consumeRate, parse, RATES } from './command';
import type { Env } from './env';
import { commandError } from './errors';
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_TOPICS, parseSetNotificationPrefs, type NotificationPrefs, type NotificationTopic } from '../../src/domain/notificationPrefs';

type Row = Record<NotificationTopic, number>;
const COLUMNS = NOTIFICATION_TOPICS.join(', ');

async function read(env: Env, uid: string): Promise<NotificationPrefs> {
  const row = await env.DB.prepare(`SELECT ${COLUMNS} FROM notification_prefs WHERE uid = ?`).bind(uid).first<Row>();
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFS };
  return Object.fromEntries(NOTIFICATION_TOPICS.map((k) => [k, row[k] !== 0])) as NotificationPrefs;
}

export async function getNotificationPrefs(env: Env, uid: string, _data: unknown, _now: number) {
  return { prefs: await read(env, uid) };
}

// Sets only the topics named, so two quick toggles never undo each other. Idempotent, no operationId.
export async function setNotificationPrefs(env: Env, uid: string, data: unknown, now: number) {
  const { prefs } = parse(parseSetNotificationPrefs, data);
  await consumeRate(env.DB, RATES.notificationPrefs, uid, now);
  // Check for either live identity in the write itself, so account deletion can win before this batch.
  // Column names come from NOTIFICATION_TOPICS (code constants), never from the request.
  const keys = NOTIFICATION_TOPICS.filter((k) => prefs[k] !== undefined);
  const values = keys.map((k) => (prefs[k] ? 1 : 0));
  const [write] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO notification_prefs (uid, ${keys.join(', ')}, updated_at) SELECT ?1, ${keys.map(() => '?').join(', ')}, ?
      WHERE EXISTS (SELECT 1 FROM devices WHERE uid = ?1)
         OR EXISTS (SELECT 1 FROM web_identities WHERE uid = ?1 AND disabled_at IS NULL)
      ON CONFLICT (uid) DO UPDATE SET ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}, updated_at = excluded.updated_at`)
      .bind(uid, ...values, now),
    // Everything on again is the default: keep no row.
    env.DB.prepare(`DELETE FROM notification_prefs WHERE uid = ? AND ${NOTIFICATION_TOPICS.map((k) => `${k} = 1`).join(' AND ')}`).bind(uid),
  ]);
  if (write.meta.changes === 0) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  return { prefs: await read(env, uid) };
}

// The accounts among `uids` that turned `topic` off.
export async function mutedUids(env: Env, uids: string[], topic: NotificationTopic): Promise<Set<string>> {
  if (uids.length === 0) return new Set();
  const { results } = await env.DB.prepare(`SELECT uid FROM notification_prefs WHERE ${topic} = 0 AND uid IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(uids)).all<{ uid: string }>();
  return new Set(results.map((r) => r.uid));
}
