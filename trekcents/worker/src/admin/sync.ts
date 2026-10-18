import { commandError } from '../errors';
import type { AdminEnv } from './env';

const UID = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Push and sync troubleshooting for one account (spec 15): what the server knows, without content. Counts, timestamps
 * and the group sequence numbers only. Client-side state (pending operations, last sync error) is never collected; the
 * user pastes their own diagnostics (ADR-005 12).
 */
export async function syncSnapshot(env: AdminEnv, uid: string, now: number) {
  if (!UID.test(uid)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid uid.');
  const db = env.DB;
  const [device, push, memberships] = await Promise.all([
    db.prepare('SELECT last_seen_at FROM devices WHERE uid = ?').bind(uid).first<{ last_seen_at: number }>(),
    db.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS newest FROM push_tokens WHERE uid = ?').bind(uid).first<{ n: number; newest: number | null }>(),
    db.prepare(`SELECT a.group_id, a.role, g.revision, g.next_seq, g.updated_at FROM access a JOIN groups g ON g.group_id = a.group_id
      WHERE a.uid = ? AND a.revoked_at IS NULL ORDER BY g.updated_at DESC LIMIT 25`).bind(uid)
      .all<{ group_id: string; role: string; revision: number; next_seq: number; updated_at: number }>(),
  ]);
  const staleMs = 30 * 24 * 60 * 60_000;
  return {
    uid,
    deviceLastSeenAt: device?.last_seen_at ?? null,
    push: { registered: (push?.n ?? 0) > 0, tokens: push?.n ?? 0, newestAt: push?.newest ?? null, stale: push?.newest != null && now - push.newest > staleMs },
    groups: memberships.results.map((m) => ({ groupId: m.group_id, role: m.role, serverRevision: m.revision, nextSeq: m.next_seq, updatedAt: m.updated_at })),
  };
}
