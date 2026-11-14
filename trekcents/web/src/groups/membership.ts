import type { AdjustmentEntry, RequestKind, RequestStatus, ResolutionMethod } from '../../../src/domain/membershipCommands';
import { OWNER_CONFIRM_AFTER_MS, resolutionEntries } from '../../../src/domain/membershipCommands';
import { normalizeDescription } from '../../../src/domain/groupCommands';
import type { PersonTotals } from '../../../src/domain/settle';
import type { ReviewPayload } from '../../../src/domain/requestReview';
import { call } from '../auth/api';
import { newId } from './api';

// In the order to clear them. OWNER_NOT_REMOVABLE and CHANGES_SAVED_COSTS come from newer workers only.
export type Blocker = 'OWNER_NOT_REMOVABLE' | 'OWNER_MUST_TRANSFER' | 'PENDING_REQUESTS' | 'BALANCE_NOT_ZERO' | 'CHANGES_SAVED_COSTS';
export interface PlanEntry { from: string; to: string; amountMinor: number; fromName: string; toName: string }
export interface MembershipPreview {
  version: number; currencyCode: string; currencyExponent: number; targetUid: string; role: string; participantId: string | null; displayName: string;
  balanceMinor: number; canLeaveNow: boolean; blockers: Blocker[]; plan: PlanEntry[]; pendingRequestIds: string[];
  candidates: { participantId: string; displayName: string; hasAccount: boolean }[];
  canDeleteGroup?: boolean; // the only owner, nobody else ever joined: they can delete the group instead of leaving
  othersInGroup?: number; // members besides the target, with an account (newer workers)
}
export interface RequestView {
  requestId: string; groupId: string; kind: RequestKind | 'EXPENSE_CREATE' | 'EXPENSE_RESTORE'; subjectId: string; requestedBy: string; status: RequestStatus;
  createdAt: number; expiresAt: number; resolvedAt: number | null;
  payload: { mode?: string; participantId?: string; method?: ResolutionMethod; entries?: AdjustmentEntry[]; names?: Record<string, string>; balanceMinor?: number; currencyCode?: string; expense?: { receiptId?: string }; successorUid?: string; successorName?: string | null; review?: ReviewPayload; summary?: { description: string; amountMinor: number; expenseDate: string }; expenseId?: string; expectedRevision?: number; bound?: unknown; threshold?: string };
  votes: { uid: string; vote: 'approve' | 'reject' | null }[];
}
export interface RequestList { approvalRequired: boolean; requests: RequestView[] }

export const previewMembership = (groupId: string, targetUid?: string) => call<MembershipPreview>('v2PreviewMembership', { groupId, ...(targetUid && { targetUid }) });
export const leaveGroup = (groupId: string) => call('v2LeaveGroup', { operationId: newId(), groupId });
/** Owner alone in the group (nobody else ever joined). ACCESS_DENIED on a retry means it is already gone. */
export const deleteGroup = (groupId: string) => call('v2DeleteGroup', { operationId: newId(), groupId })
  .catch((e: unknown) => { if ((e as { code?: unknown } | null)?.code !== 'ACCESS_DENIED') throw e; });
export const removeMember = (groupId: string, targetUid: string) => call('v2RemoveMember', { operationId: newId(), groupId, targetUid });
export const proposeResolution = (b: { groupId: string; targetUid: string; method: ResolutionMethod; recipientParticipantIds?: string[]; remainderParticipantId?: string; version: number }) =>
  call<RequestView>('v2ProposeResolution', { operationId: newId(), ...b });
export const respondToRequest = (requestId: string, approve: boolean) => call('v2RespondToRequest', { operationId: newId(), requestId, approve });
export const confirmPaymentAsOwner = (requestId: string) => call<RequestView>('v2ConfirmPaymentAsOwner', { operationId: newId(), requestId });
export const cancelRequest = (requestId: string) => call('v2CancelRequest', { operationId: newId(), requestId });
export const listRequests = (groupId: string) => call<RequestList>('v2ListRequests', { groupId });
export const transferOwnership = (groupId: string, successorUid: string) => call('v2TransferOwnership', { operationId: newId(), groupId, successorUid });
export const claimOwnership = (groupId: string) => call('v2ClaimOwnership', { operationId: newId(), groupId });
export const setApprovalRequired = (groupId: string, enabled: boolean) => call('v2SetApprovalRequired', { groupId, enabled });
/** Owner only. Blank clears it; the server normalizes too and rejects more than 3 lines or 200 characters. No notification. */
export const setGroupDescription = (groupId: string, text: string) =>
  call<{ description: string | null }>('v2SetGroupDescription', { groupId, description: normalizeDescription(text) });
export const renameGroup = (groupId: string, name: string) => call<{ name: string }>('v2RenameGroup', { groupId, name });
export const requestExpenseChange = (groupId: string, kind: 'delete' | 'update', expenseId: string, expectedRevision: number, expense?: Record<string, unknown>) =>
  call('v2RequestExpenseChange', { operationId: newId(), groupId, kind, expenseId, expectedRevision, ...(expense && { expense }) });
export const deleteAccount = (ownerlessGroupIds: string[] = []) => call<{ deleted: true }>('v2DeleteAccount', { confirm: true, ...(ownerlessGroupIds.length && { ownerlessGroupIds }) });

/** Entries the chosen option would record. SETTLE and WRITE_OFF use the server's plan; TRANSFER splits the balance across recipients. */
export function entriesFor(p: MembershipPreview, method: ResolutionMethod, recipients: string[], remainder?: string): { entries: PlanEntry[]; remainderId?: string } {
  if (method !== 'TRANSFER') return { entries: p.plan };
  if (!p.participantId) return { entries: [] };
  const r = resolutionEntries('TRANSFER', p.participantId, new Map([[p.participantId, { balanceMinor: p.balanceMinor } as PersonTotals]]), recipients, remainder);
  const name = (id: string) => (id === p.participantId ? p.displayName : p.candidates.find((c) => c.participantId === id)?.displayName ?? '');
  return { entries: r.entries.map((e) => ({ ...e, fromName: name(e.from), toName: name(e.to) })), remainderId: r.remainderId };
}

/** Pending requests that still need my vote. */
export const needsMyVote = (list: RequestView[], uid: string) => list.filter((r) => r.status === 'pending' && r.votes.some((v) => v.uid === uid && v.vote === null));

const VOTES = 'trekcents.votes.';
export function rememberVotes(groupId: string, n: number) { try { sessionStorage.setItem(VOTES + groupId, String(n)); } catch { /* storage unavailable */ } }
export function recalledVotes(groupId: string): number { try { return Number(sessionStorage.getItem(VOTES + groupId)) || 0; } catch { return 0; } }

// Payments between two other people whose receiver hasn't answered for OWNER_CONFIRM_AFTER_MS: an owner may confirm them.
// Mirrors worker confirmPaymentAsOwner (and the app's ownerConfirmables): never the owner's own payment, never one awaiting
// the owner's own vote.
export const ownerConfirmable = (list: RequestView[], uid: string, myParticipantId: string | null, now: number) =>
  list.filter((r) => r.kind === 'EXPENSE_CREATE' && r.status === 'pending' && !!r.payload.review?.payment
    && r.requestedBy !== uid && r.payload.review.payment.senderParticipantId !== myParticipantId
    && !r.votes.some((v) => v.uid === uid) && r.votes.some((v) => v.vote === null)
    && now - r.createdAt >= OWNER_CONFIRM_AFTER_MS && r.expiresAt > now);
