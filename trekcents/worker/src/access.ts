import type { Role } from '../../src/domain/schema';
import { commandError } from './errors';

export const READ: readonly Role[] = ['owner', 'editor', 'viewer'];
export const WRITE: readonly Role[] = ['owner', 'editor'];
export const OWNER: readonly Role[] = ['owner'];

export interface Access { role: Role; linkedParticipantId: string | null; revision: number }

// Every command calls this before touching group data. "No such group" and "not a member"
// answer alike so group ids can't be probed.
export async function requireAccess(db: D1Database, uid: string, groupId: unknown, allowed: readonly Role[]): Promise<Access> {
  if (typeof groupId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(groupId)) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Bad group id.');
  }
  const row = await db.prepare('SELECT role, linked_participant_id, revoked_at, revision FROM access WHERE group_id = ? AND uid = ?')
    .bind(groupId, uid).first<{ role: Role; linked_participant_id: string | null; revoked_at: number | null; revision: number }>();
  if (!row) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  if (row.revoked_at != null) throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
  if (!allowed.includes(row.role)) throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Your role cannot do this.');
  return { role: row.role, linkedParticipantId: row.linked_participant_id, revision: row.revision };
}

// Re-asserts, inside a write's batch, the access row `requireAccess` read. Every change to an access row
// (revoke, re-grant) bumps its revision, so if one committed in between, the INSERT proposes NULL for a NOT NULL
// column and the whole batch aborts; the retry's `requireAccess` then gives the real answer. Put it first in the
// batch, before anything else touches the same row. It is an INSERT, not an UPDATE, so it fails closed when the row
// is gone too (group deleted in between): an UPDATE would match zero rows and pass, letting the batch write orphans.
// When the row is as expected the insert collides with it on the primary key and the no-op upsert leaves it unchanged.
export const accessGuard = (db: D1Database, groupId: string, uid: string, revision: number) =>
  db.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by)
    SELECT ?1, ?2, 'viewer', 0, CASE WHEN EXISTS (SELECT 1 FROM access WHERE group_id = ?1 AND uid = ?2 AND revision = ?3 AND revoked_at IS NULL) THEN ?3 ELSE NULL END, 0, ?2
    WHERE true ON CONFLICT (group_id, uid) DO UPDATE SET revision = revision`)
    .bind(groupId, uid, revision);
