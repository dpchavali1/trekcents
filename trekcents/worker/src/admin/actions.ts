import { commandError } from '../errors';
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
  if (now - session.reauthAt > REAUTH_WINDOW_MS) throw commandError('permission-denied', 'ACCESS_DENIED', 'Re-authentication needed: sign out and sign in again, then retry.');
}

/**
 * Runs `fn` once per (admin, key). A retry with the same key and action replays the stored result and writes no second
 * audit row; the same key for a different action is refused. Callers pass the audit write inside `fn`.
 */
export async function withIdempotency<T>(env: AdminEnv, session: AdminSession, key: string, action: string, now: number, fn: () => Promise<T>): Promise<{ result: T; replayed: boolean }> {
  const row = await env.DB.prepare('SELECT action, result_json FROM admin_idempotency WHERE admin_id = ? AND idem_key = ? AND expires_at > ?')
    .bind(session.adminId, key, now).first<{ action: string; result_json: string | null }>();
  if (row) {
    if (row.action !== action) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'That idempotency key was used for a different action.');
    return { result: JSON.parse(row.result_json ?? 'null') as T, replayed: true };
  }
  const result = await fn();
  await env.DB.prepare('INSERT OR REPLACE INTO admin_idempotency (idem_key, admin_id, action, result_json, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(key, session.adminId, action, JSON.stringify(result), now + IDEM_TTL_MS).run();
  return { result, replayed: false };
}
