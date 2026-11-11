import { canonical } from '../command';
import { sha256Hex } from '../crypto';
import { commandError } from '../errors';
import { auditStmt } from './audit';
import type { AdminSession } from './auth';
import type { AdminEnv } from './env';

/** Reason codes a destructive action must carry (ADR-005 7). Free text is optional and capped like the audit column. */
export const REASON_CODES = ['COMPROMISE', 'USER_REQUEST', 'SUPPORT_CASE', 'ABUSE', 'OTHER'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

const IDEM_TTL_MS = 24 * 60 * 60_000;
/** "All sessions" is high risk: the admin must have signed in recently (spec 26, audit 2.5 "R"). */
export const REAUTH_WINDOW_MS = 15 * 60_000;

export interface ActionBody { reasonCode: ReasonCode; reasonText?: string; idempotencyKey: string; confirm: string; [k: string]: unknown }

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 4096) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Request too large.');
  try {
    const v = JSON.parse(text);
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch { /* fall through */ }
  throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Expected a JSON object.');
}

/** Validates the common destructive-action fields: reason code, optional short text, idempotency key, and the typed confirmation word. */
export function parseAction(body: Record<string, unknown>, confirmWord: string): ActionBody {
  const reasonCode = body.reasonCode;
  if (typeof reasonCode !== 'string' || !(REASON_CODES as readonly string[]).includes(reasonCode)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'A reason is required.');
  const reasonText = body.reasonText;
  if (reasonText !== undefined && (typeof reasonText !== 'string' || reasonText.length > 200)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Reason text is too long.');
  const key = body.idempotencyKey;
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'An idempotency key is required.');
  if (body.confirm !== confirmWord) throw commandError('invalid-argument', 'INVALID_ARGUMENT', `Type ${confirmWord} to continue.`);
  return { ...body, reasonCode: reasonCode as ReasonCode, reasonText: reasonText as string | undefined, idempotencyKey: key, confirm: confirmWord };
}

export function requireRecentAuth(session: AdminSession, now: number) {
  if (now - session.reauthAt > REAUTH_WINDOW_MS) throw commandError('permission-denied', 'ACCESS_DENIED', 'Re-authentication needed: use "Confirm it is you", then retry.');
}

/** What one attempt of an admin action commits. `audit: null` records the key but no audit row (a no-op change). */
export interface AdminPlan<T> {
  statements: D1PreparedStatement[];
  result: T;
  audit: { targetType: string; targetId: string; before?: unknown; after?: unknown } | null;
}

/**
 * The acting admin must still hold the role the session was authorised with, and be enabled, when the batch commits. It
 * proposes NULL for the NOT NULL role column otherwise, which aborts the whole batch (like command.ts guardedBump).
 */
export const actorGuard = (db: D1Database, session: AdminSession) =>
  db.prepare('UPDATE admin_users SET role = CASE WHEN role = ?2 AND disabled_at IS NULL THEN role ELSE NULL END WHERE admin_id = ?1')
    .bind(session.adminId, session.role);

const isConstraint = (e: unknown) => /constraint|SQLITE_/i.test(String(e));
const MAX_ATTEMPTS = 5;

/**
 * Runs one destructive admin action exactly once per (admin, key). Every attempt: replay or refuse a used key, recheck
 * the actor's live standing, read state in `plan`, then commit the change, its audit row and the key's record in ONE
 * batch. So the change never lands without its audit and replay record, and a simultaneous call with the same key loses
 * on the key's primary key (its whole batch, change included, rolls back) and then replays the winner's result.
 *
 * The key is bound to the request: the same key with any other field (target, role, reason...) is refused rather than
 * replaying a result for something else. A constraint failure (lost race on the audit tail, the key, or a guard in
 * `plan`'s statements) re-runs everything from the reads, so the retry answers from the winner's state.
 */
export async function runAdminAction<T>(env: AdminEnv, session: AdminSession, a: ActionBody, action: string, now: number, requestId: string,
  plan: () => Promise<AdminPlan<T>>): Promise<T> {
  const db = env.DB;
  const { idempotencyKey: key, confirm: _confirm, ...request } = a;
  const requestHash = await sha256Hex(canonical({ action, request }));
  for (let attempt = 1; ; attempt++) {
    const row = await db.prepare('SELECT action, request_hash, result_json FROM admin_idempotency WHERE admin_id = ? AND idem_key = ? AND expires_at > ?')
      .bind(session.adminId, key, now).first<{ action: string; request_hash: string | null; result_json: string | null }>();
    if (row) {
      if (row.action !== action || row.request_hash !== requestHash) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'That idempotency key was used for a different request.');
      return JSON.parse(row.result_json ?? 'null') as T;
    }
    const live = await db.prepare('SELECT role, disabled_at FROM admin_users WHERE admin_id = ?').bind(session.adminId).first<{ role: string; disabled_at: number | null }>();
    if (!live || live.role !== session.role || live.disabled_at !== null) throw commandError('permission-denied', 'ACCESS_DENIED', 'Your access changed. Reload the page and try again.');
    const p = await plan();
    const statements = [
      actorGuard(db, session),
      ...p.statements,
      // An expired record of this key gives way to the new one in the same commit.
      db.prepare('DELETE FROM admin_idempotency WHERE admin_id = ? AND idem_key = ? AND expires_at <= ?').bind(session.adminId, key, now),
      db.prepare('INSERT INTO admin_idempotency (idem_key, admin_id, action, request_hash, result_json, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(key, session.adminId, action, requestHash, JSON.stringify(p.result), now + IDEM_TTL_MS),
    ];
    if (p.audit) {
      statements.push(await auditStmt(db, { adminId: session.adminId, role: session.role, action, ...p.audit, reasonCode: a.reasonCode, reasonText: a.reasonText, requestId }, now));
    }
    try {
      await db.batch(statements);
      return p.result;
    } catch (e) {
      if (!isConstraint(e)) throw e;
      if (attempt >= MAX_ATTEMPTS) throw commandError('aborted', 'CONFLICT', 'Busy, please retry.');
    }
  }
}
