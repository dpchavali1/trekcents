// Outbox → expense (T07) and participant (T10) callables. Turns an outbound operation into a typed
// request and the command's typed error into a SyncFailure, so the worker can
// tell offline from conflict from "your access was removed" (spec 6.2–6.4).
// Firebase-free: `call` is httpsCallable on device and the handlers in tests.
import { isCommandErrorCode, isErrorReason, type CommandErrorCode, type CommandErrorDetails, type ErrorReason } from '../domain/commandErrors';
import { isShareMode } from '../domain/allocate';
import { EXPENSE_FIELDS } from '../domain/expenseCommands';
import type { SyncFailure } from './outbox';
import { cloudErrorMessage, isNetworkError } from './session';
import type { EntityType } from './repo';
import type { OutboundOp, Send, SendResult, ServerVersion } from './sync';

// `expectedAccount` is the account the request was made for; the server refuses it (ACCOUNT_CHANGED) under any other.
export type Call = (name: string, data: unknown, expectedAccount?: string) => Promise<unknown>;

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
    if (k === 'splitShares' && !isShareMode(String(p.splitMode))) continue;
    if (k === 'payerContributions' && p[k] === null) continue;
    expense[k] = p[k];
  }
  return {
    name,
    data: op.opType === 'create' ? { ...base, expense } : { ...base, expectedRevision: op.expectedRevision, expense },
  };
}

export const PARTICIPANT_CALLABLES = {
  create: 'v2AddParticipant',
  update: 'v2UpdateParticipant',
} as const;

// The payload is already the request body minus the envelope (repo.ts).
export function participantRequest(op: OutboundOp): { name: string; data: unknown } | null {
  if (op.opType === 'delete') return null; // people are never silently deleted (spec 3.3)
  const base = { operationId: op.clientOperationId, groupId: op.groupId, ...(op.payload as object) };
  return op.opType === 'create'
    ? { name: PARTICIPANT_CALLABLES.create, data: base }
    : { name: PARTICIPANT_CALLABLES.update, data: { ...base, expectedRevision: op.expectedRevision } };
}

export function categoryRequest(op: OutboundOp): { name: string; data: unknown } | null {
  if (op.opType === 'delete') return null;
  const name = op.entityType === 'categoryOverride' ? 'v2SetCategoryOverride' : op.opType === 'create' ? 'v2CreateCategory' : 'v2UpdateCategory';
  return { name, data: { operationId: op.clientOperationId, groupId: op.groupId, ...(op.payload as object), ...(op.opType === 'create' ? {} : { expectedRevision: op.expectedRevision }) } };
}

// Payload (repo.ts): `{recurring}` to create; `{recurringId, recurring}` or `{recurringId, archive: true}` to update.
export function recurringRequest(op: OutboundOp): { name: string; data: unknown } | null {
  if (op.opType === 'delete') return null; // Remove archives
  const base = { operationId: op.clientOperationId, groupId: op.groupId, ...(op.payload as object) };
  return op.opType === 'create'
    ? { name: 'v2CreateRecurring', data: base }
    : { name: 'v2UpdateRecurring', data: { ...base, expectedRevision: op.expectedRevision } };
}

// The reason shown after "Could not sync: " (English until T11).
export function syncReason(code: CommandErrorCode, entity: EntityType = 'expense', reason?: ErrorReason): string {
  if (reason) return cloudErrorMessage(code, reason);
  switch (code) {
    case 'CATEGORY_DUPLICATE':
      return 'A category with this name already exists. Choose it or rename your category.';
    case 'CATEGORY_ARCHIVED':
      return 'This category was archived. Choose another category; your change is kept on this phone.';
    case 'CONFLICT':
      if (entity === 'category' || entity === 'categoryOverride') return 'This category setting changed on another phone';
      if (entity === 'recurring') return 'This recurring expense changed on another phone';
      return entity === 'participant' ? 'This person was changed on another phone' : 'This expense changed on another phone';
    case 'ACCESS_REVOKED':
    case 'ACCESS_DENIED':
      return 'Your access to this group was removed. Your change is kept on this phone and can be exported.';
    case 'ROLE_FORBIDDEN':
      return "Your role in this group can't make this change. Your change is kept on this phone.";
    case 'PAYER_BEFORE_JOIN':
      return entity === 'participant'
        ? 'They already paid for something before that date. Change that expense first.'
        : 'The person who paid had not joined the group by this date.';
    default:
      return cloudErrorMessage(code);
  }
}

export function failureOf(e: unknown, entity: EntityType = 'expense'): { failure: SyncFailure; server?: ServerVersion } {
  if (isNetworkError(e)) return { failure: { kind: 'offline' } };
  const details = (e as { details?: Partial<CommandErrorDetails> } | null)?.details;
  const code = details?.code;
  if (!isCommandErrorCode(code)) {
    return { failure: { kind: 'transient', message: e instanceof Error ? e.message : String(e) } };
  }
  const message = syncReason(code, entity, isErrorReason(details?.reason) ? details.reason : undefined);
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
    // The row was queued by an account this phone no longer sends as (mid-switch). Stop the pass and keep the change
    // for that account's own profile; it is never rejected, rewritten or sent as the new account.
    case 'ACCOUNT_CHANGED':
      return { failure: { kind: 'offline' } };
    case 'AUTH_REQUIRED':
    case 'NOT_CONFIGURED':
      // Sign-in recovers on its own; retry with backoff rather than ask the user.
      return { failure: { kind: 'transient', message } };
    default:
      return { failure: { kind: 'rejected', code, message }, server };
  }
}

// A group that needs approval refuses direct edits and deletes. The same change goes out as a request instead
// (the operation id carries over, so a retry can't ask twice) and the local copy stops: it is terminal, not retried.
export const APPROVAL_SENT_REASON = 'Sent for approval. It changes once everyone affected agrees.';

export function approvalRequest(op: OutboundOp): { name: string; data: unknown } | null {
  if (op.entityType === 'participant' && op.opType !== 'delete') {
    // Join-date, policy and retroactive-addition changes alter saved splits, so they are asked for too.
    const { operationId: _o, groupId: _g, ...participant } = participantRequest(op)!.data as Record<string, unknown>;
    return {
      name: 'v2RequestParticipantChange',
      data: { operationId: op.clientOperationId, groupId: op.groupId, kind: op.opType === 'create' ? 'add' : 'update', participant },
    };
  }
  if (op.entityType !== 'expense' || op.opType === 'create') return null;
  const direct = expenseRequest(op).data as { expense?: unknown };
  return {
    name: 'v2RequestExpenseChange',
    data: {
      operationId: op.clientOperationId, groupId: op.groupId, kind: op.opType, expenseId: op.entityId,
      expectedRevision: op.expectedRevision, ...(op.opType === 'update' && { expense: direct.expense }),
    },
  };
}

// A repayment claimed by someone other than its receiver (or a restore) is filed by the server as a request and the
// refusal carries its id: nothing more to send. Terminal, so it can't loop, and a resend finds the same open request.
export const APPROVAL_SENT_CODE = 'APPROVAL_SENT';

export function createOutboxSend(call: Call): Send {
  return async (op) => {
    const req = op.entityType === 'expense' ? expenseRequest(op) : op.entityType === 'participant' ? participantRequest(op)
      : op.entityType === 'recurring' ? recurringRequest(op) : categoryRequest(op);
    if (!req) return { kind: 'failed', failure: { kind: 'rejected', code: 'UNSUPPORTED', message: 'Not supported' } };
    let res: ServerVersion;
    try {
      res = (await call(req.name, req.data, op.uid)) as ServerVersion;
    } catch (e) {
      const d = (e as { details?: { code?: unknown; requestId?: unknown } } | null)?.details;
      const required = d?.code === 'APPROVAL_REQUIRED';
      if (required && (typeof d?.requestId === 'string' || (op.entityType === 'expense' && op.opType === 'create'))) {
        return { kind: 'failed', requestId: typeof d?.requestId === 'string' ? d.requestId : undefined,
          failure: { kind: 'rejected', code: APPROVAL_SENT_CODE, message: APPROVAL_SENT_REASON } };
      }
      const approval = required ? approvalRequest(op) : null;
      if (approval) {
        try {
          const filed = await call(approval.name, approval.data, op.uid) as { requestId?: string };
          if (!filed?.requestId) throw new Error('Approval response did not identify the request.');
          return { kind: 'failed', requestId: filed.requestId, failure: { kind: 'rejected', code: APPROVAL_SENT_CODE, message: APPROVAL_SENT_REASON } };
        } catch (e2) {
          return { kind: 'failed', ...failureOf(e2, op.entityType) } satisfies SendResult;
        }
      }
      return { kind: 'failed', ...failureOf(e, op.entityType) } satisfies SendResult;
    }
    return { kind: 'ok', revision: res.revision, doc: res.doc };
  };
}
