// Outbox → expense callables (T07). Turns an outbound operation into a typed
// request and the command's typed error into a SyncFailure, so the worker can
// tell offline from conflict from "your access was removed" (spec 6.2–6.4).
// Firebase-free: `call` is httpsCallable on device and the handlers in tests.
import { isCommandErrorCode, type CommandErrorCode, type CommandErrorDetails } from '../domain/commandErrors';
import { EXPENSE_FIELDS } from '../domain/expenseCommands';
import type { SyncFailure } from './outbox';
import { cloudErrorMessage, isNetworkError } from './session';
import type { OutboundOp, Send, SendResult, ServerVersion } from './sync';

export type Call = (name: string, data: unknown) => Promise<unknown>;

export const EXPENSE_CALLABLES = {
  create: 'v2CreateExpense',
  update: 'v2UpdateExpense',
  delete: 'v2DeleteExpense',
} as const;

// Only contract fields go out: a payload rehydrated from a server doc may
// carry revision/createdAt etc., which the server would reject as unknown.
export function expenseRequest(op: OutboundOp): { name: string; data: unknown } {
  const base = { operationId: op.clientOperationId, groupId: op.groupId };
  const name = EXPENSE_CALLABLES[op.opType];
  if (op.opType === 'delete') {
    return { name, data: { ...base, expenseId: op.entityId, expectedRevision: op.expectedRevision } };
  }
  const p = op.payload as Record<string, unknown>;
  const expense: Record<string, unknown> = {};
  for (const k of EXPENSE_FIELDS) {
    if (p[k] === undefined) continue;
    if (k === 'explicitParticipantIds' && p.splitMode !== 'EXPLICIT_EQUAL') continue;
    expense[k] = p[k];
  }
  return {
    name,
    data: op.opType === 'create' ? { ...base, expense } : { ...base, expectedRevision: op.expectedRevision, expense },
  };
}

// The reason shown after "Could not sync: " (English until T11).
export function syncReason(code: CommandErrorCode): string {
  switch (code) {
    case 'CONFLICT':
      return 'This expense changed on another phone';
    case 'ACCESS_REVOKED':
    case 'ACCESS_DENIED':
      return 'Your access to this group was removed. Your change is kept on this phone and can be exported.';
    case 'ROLE_FORBIDDEN':
      return "Your role in this group can't add or change expenses. Your change is kept on this phone.";
    case 'PAYER_BEFORE_JOIN':
      return 'The person who paid had not joined the trip by this date.';
    default:
      return cloudErrorMessage(code);
  }
}

export function failureOf(e: unknown): { failure: SyncFailure; server?: ServerVersion } {
  if (isNetworkError(e)) return { failure: { kind: 'offline' } };
  const details = (e as { details?: Partial<CommandErrorDetails> } | null)?.details;
  const code = details?.code;
  if (!isCommandErrorCode(code)) {
    return { failure: { kind: 'transient', message: e instanceof Error ? e.message : String(e) } };
  }
  const message = syncReason(code);
  const server = details?.server;
  switch (code) {
    case 'CONFLICT':
      return { failure: { kind: 'conflict', message }, server };
    case 'ACCESS_DENIED':
    case 'ACCESS_REVOKED':
    case 'ROLE_FORBIDDEN':
      return { failure: { kind: 'permission-denied', message } };
    case 'RATE_LIMITED':
      return { failure: { kind: 'rate-limited', retryAfterMs: 60_000 } };
    case 'LIMIT_REACHED':
      return { failure: { kind: 'over-quota', message } };
    case 'OFFLINE':
      return { failure: { kind: 'offline' } };
    case 'AUTH_REQUIRED':
    case 'NOT_CONFIGURED':
      // Sign-in recovers on its own; retry with backoff rather than ask the user.
      return { failure: { kind: 'transient', message } };
    default:
      return { failure: { kind: 'rejected', code, message }, server };
  }
}

export function createExpenseSend(call: Call): Send {
  return async (op) => {
    if (op.entityType !== 'expense') {
      // Participant changes go through the outbox from T10.
      return { kind: 'failed', failure: { kind: 'rejected', code: 'UNSUPPORTED', message: 'Not supported yet' } };
    }
    const { name, data } = expenseRequest(op);
    let res: ServerVersion;
    try {
      res = (await call(name, data)) as ServerVersion;
    } catch (e) {
      return { kind: 'failed', ...failureOf(e) } satisfies SendResult;
    }
    return { kind: 'ok', revision: res.revision, doc: res.doc };
  };
}
