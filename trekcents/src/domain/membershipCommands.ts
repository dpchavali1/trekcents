// Leaving, removal with a balance, ownership transfer and change requests (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md).
// Parsers and the pure balance-resolution maths live here so the worker and both apps agree.
import { LIMITS, ValidationError, description, id, int, isId, oneOf, optional, parseAddParticipant, parseUpdateParticipant, record, text, type Rec } from './groupCommands';
import { suggestTransfers, type PersonTotals } from './settle';
import { parseExpenseFields, type ExpenseFields } from './expenseCommands';

export const REQUEST_EXPIRY_MS = 7 * 24 * 3600_000;
export const REMINDER_AFTER_MS = [2 * 24 * 3600_000, 5 * 24 * 3600_000] as const;
// A group owner may confirm a payment for a receiver who hasn't answered once the first reminder has gone out.
export const OWNER_CONFIRM_AFTER_MS = REMINDER_AFTER_MS[0];
export const CREATOR_GRACE_MS = 10 * 60_000;
export const OWNER_INACTIVE_MS = 14 * 24 * 3600_000;

export type ResolutionMethod = 'SETTLE' | 'TRANSFER' | 'WRITE_OFF';
export const RESOLUTION_METHODS: readonly ResolutionMethod[] = ['SETTLE', 'TRANSFER', 'WRITE_OFF'];

export type RequestKind = 'REMOVAL' | 'OWNER_TRANSFER' | 'OWNER_TAKEOVER' | 'EXPENSE_DELETE' | 'EXPENSE_UPDATE' | 'PARTICIPANT_CHANGE';
export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'expired' | 'stale';

// A ledger adjustment: `from` hands `amountMinor` to `to`, recorded as a repayment (see repayment.ts).
export interface AdjustmentEntry { from: string; to: string; amountMinor: number }

const uid = (r: Rec, k: string) => {
  const v = r[k];
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new ValidationError(k);
  return v;
};

export const parseGroupOnly = (v: unknown) => ({ groupId: id(record(v, ['groupId']), 'groupId') });

export function parsePreviewMembership(v: unknown) {
  const r = record(v, ['groupId', 'targetUid']);
  return { groupId: id(r, 'groupId'), targetUid: r.targetUid === undefined ? undefined : uid(r, 'targetUid') };
}

export function parseLeaveGroup(v: unknown) {
  const r = record(v, ['operationId', 'groupId']);
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId') };
}

export function parseDeleteGroup(v: unknown) {
  const r = record(v, ['operationId', 'groupId']);
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId') };
}

export interface ProposeResolutionRequest {
  operationId: string; groupId: string; targetUid: string; method: ResolutionMethod;
  recipientParticipantIds?: string[]; remainderParticipantId?: string; version: number;
}
export function parseProposeResolution(v: unknown): ProposeResolutionRequest {
  const r = record(v, ['operationId', 'groupId', 'targetUid', 'method', 'recipientParticipantIds', 'remainderParticipantId', 'version']);
  let recipients: string[] | undefined;
  if (r.recipientParticipantIds !== undefined) {
    const a = r.recipientParticipantIds;
    if (!Array.isArray(a) || a.length < 1 || a.length > 50 || !a.every(isId)) throw new ValidationError('recipientParticipantIds');
    recipients = [...new Set(a as string[])].sort();
  }
  return {
    operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), targetUid: uid(r, 'targetUid'),
    method: oneOf(r, 'method', RESOLUTION_METHODS), ...(recipients && { recipientParticipantIds: recipients }),
    ...(optional(r, 'remainderParticipantId', id) !== undefined && { remainderParticipantId: id(r, 'remainderParticipantId') }),
    version: int(r, 'version', 1, Number.MAX_SAFE_INTEGER),
  };
}

export function parseRespond(v: unknown) {
  const r = record(v, ['operationId', 'requestId', 'approve']);
  if (typeof r.approve !== 'boolean') throw new ValidationError('approve');
  return { operationId: id(r, 'operationId'), requestId: id(r, 'requestId'), approve: r.approve };
}

export function parseCancel(v: unknown) {
  const r = record(v, ['operationId', 'requestId']);
  return { operationId: id(r, 'operationId'), requestId: id(r, 'requestId') };
}

export function parseTransferOwnership(v: unknown) {
  const r = record(v, ['operationId', 'groupId', 'successorUid']);
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), successorUid: uid(r, 'successorUid') };
}

export function parseSetApprovalRequired(v: unknown): { groupId: string; enabled: boolean } {
  const r = record(v, ['groupId', 'enabled']);
  if (typeof r.enabled !== 'boolean') throw new ValidationError('enabled');
  return { groupId: id(r, 'groupId'), enabled: r.enabled };
}

// null (or text that is empty once cleaned up) removes the description.
export function parseSetGroupDescription(v: unknown): { groupId: string; description: string | null } {
  const r = record(v, ['groupId', 'description']);
  if (!('description' in r)) throw new ValidationError('description');
  return { groupId: id(r, 'groupId'), description: description(r, 'description') };
}

export function parseRenameGroup(v: unknown): { groupId: string; name: string } {
  const r = record(v, ['groupId', 'name']);
  return { groupId: id(r, 'groupId'), name: text(r, 'name', LIMITS.groupName) };
}

export interface RequestExpenseChange {
  operationId: string; groupId: string; kind: 'delete' | 'update'; expenseId: string; expectedRevision: number; expense?: ExpenseFields;
}
export function parseRequestExpenseChange(v: unknown): RequestExpenseChange {
  const r = record(v, ['operationId', 'groupId', 'kind', 'expenseId', 'expectedRevision', 'expense']);
  const kind = oneOf(r, 'kind', ['delete', 'update'] as const);
  if ((kind === 'update') !== (r.expense !== undefined)) throw new ValidationError('expense');
  const expense = kind === 'update' ? parseExpenseFields(r.expense) : undefined;
  if (expense && expense.expenseId !== id(r, 'expenseId')) throw new ValidationError('expenseId');
  return {
    operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), kind, expenseId: id(r, 'expenseId'),
    expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER), ...(expense && { expense }),
  };
}

// The participant command to apply once everyone affected agrees; `participant` is that command's body without the envelope.
export interface RequestParticipantChange {
  operationId: string; groupId: string; kind: 'add' | 'update'; participant: Record<string, unknown>;
}
export function parseRequestParticipantChange(v: unknown): RequestParticipantChange {
  const r = record(v, ['operationId', 'groupId', 'kind', 'participant']);
  const kind = oneOf(r, 'kind', ['add', 'update'] as const);
  const operationId = id(r, 'operationId');
  const groupId = id(r, 'groupId');
  if (typeof r.participant !== 'object' || r.participant === null || Array.isArray(r.participant)) throw new ValidationError('participant');
  const body = { operationId, groupId, ...(r.participant as object) };
  const parsed = kind === 'add' ? parseAddParticipant(body) : parseUpdateParticipant(body);
  const { operationId: _o, groupId: _g, ...participant } = parsed;
  return { operationId, groupId, kind, participant: participant as Record<string, unknown> };
}

// `ownerlessGroupIds`: groups where this is the last owner and the user agreed they go on with no owner.
export function parseDeleteAccount(v: unknown): { confirm: true; ownerlessGroupIds: string[] } {
  const r = record(v, ['confirm', 'ownerlessGroupIds']);
  if (r.confirm !== true) throw new ValidationError('confirm');
  const a = r.ownerlessGroupIds ?? [];
  if (!Array.isArray(a) || a.length > 500 || !a.every(isId)) throw new ValidationError('ownerlessGroupIds');
  return { confirm: true, ownerlessGroupIds: a };
}

// Which entries bring `target`'s balance to exactly zero.
//  SETTLE / WRITE_OFF: the greedy repayment plan (settle.ts) restricted to the target's own transfers.
//  TRANSFER: the balance moves to the recipients in equal shares; the rounding remainder goes to `remainderId`
//  (or the lowest id) and is returned so the preview can name that person.
export function resolutionEntries(
  method: ResolutionMethod, target: string, people: ReadonlyMap<string, PersonTotals>, recipients: readonly string[] = [], remainderId?: string,
): { entries: AdjustmentEntry[]; remainderId?: string } {
  const balance = people.get(target)?.balanceMinor ?? 0;
  if (balance === 0) return { entries: [] };
  if (method !== 'TRANSFER') {
    return { entries: suggestTransfers(people).filter((t) => t.fromParticipantId === target || t.toParticipantId === target)
      .map((t) => ({ from: t.fromParticipantId, to: t.toParticipantId, amountMinor: t.amountMinor })) };
  }
  const ids = [...new Set(recipients)].filter((p) => p !== target).sort();
  if (ids.length === 0) return { entries: [] };
  const total = Math.abs(balance);
  const base = Math.floor(total / ids.length);
  const remainder = total - base * ids.length;
  const named = remainderId && ids.includes(remainderId) ? remainderId : ids[0];
  const entries = ids.map((p) => {
    const amountMinor = base + (p === named ? remainder : 0);
    return balance < 0 ? { from: target, to: p, amountMinor } : { from: p, to: target, amountMinor };
  }).filter((e) => e.amountMinor > 0);
  return { entries, remainderId: named };
}
