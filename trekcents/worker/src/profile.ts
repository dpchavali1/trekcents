// Account-wide display name: a default for "your name" fields. It never renames a person inside a group.
import { parse } from './command';
import type { Env } from './env';
import { parseSetProfile } from '../../src/domain/groupCommands';

export async function getProfile(env: Env, uid: string, _data: unknown, _now: number) {
  const row = await env.DB.prepare('SELECT display_name FROM profiles WHERE uid = ?').bind(uid).first<{ display_name: string }>();
  return { displayName: row?.display_name ?? null };
}

// Sets a value, so it is idempotent and carries no operationId. An empty name clears it.
export async function setProfile(env: Env, uid: string, data: unknown, now: number) {
  const { displayName } = parse(parseSetProfile, data);
  if (displayName === '') await env.DB.prepare('DELETE FROM profiles WHERE uid = ?').bind(uid).run();
  else {
    await env.DB.prepare(`INSERT INTO profiles (uid, display_name, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (uid) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at`).bind(uid, displayName, now).run();
  }
  return { displayName: displayName === '' ? null : displayName };
}
