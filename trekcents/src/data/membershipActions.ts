// Leaving, removal, balance resolution, change requests, ownership and account deletion
// (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md). All online-only: each reports success only when the server answered.
import type { RequestKind, RequestStatus, ResolutionMethod } from '../domain/membershipCommands';
import type { ReviewPayload } from '../domain/requestReview';
import { isSample } from './sample';
import type { Call } from './expenseTransport';
import type { GroupStore } from './groups';
import { runCloudCommand, type CloudResult, type SessionDeps } from './session';

export const MEMBERSHIP_CALLABLES = {
  preview: 'v2PreviewMembership',
  leave: 'v2LeaveGroup',
  remove: 'v2RemoveMember',
  propose: 'v2ProposeResolution',
  respond: 'v2RespondToRequest',
  confirmAsOwner: 'v2ConfirmPaymentAsOwner',
  cancel: 'v2CancelRequest',
  list: 'v2ListRequests',
  transfer: 'v2TransferOwnership',
  claim: 'v2ClaimOwnership',
  approval: 'v2SetApprovalRequired',
  rename: 'v2RenameGroup',
  deleteGroup: 'v2DeleteGroup',
  requestChange: 'v2RequestExpenseChange',
  deleteAccount: 'v2DeleteAccount',
} as const;

// In the order to clear them. CHANGES_SAVED_COSTS and OWNER_NOT_REMOVABLE come from newer workers only.
export type MembershipBlocker = 'OWNER_NOT_REMOVABLE' | 'OWNER_MUST_TRANSFER' | 'PENDING_REQUESTS' | 'BALANCE_NOT_ZERO' | 'CHANGES_SAVED_COSTS';
export interface PlanEntry { from: string; to: string; amountMinor: number; fromName: string; toName: string }
export interface MembershipPreview {
  version: number;
  currencyCode: string;
  currencyExponent: number;
  targetUid: string;
  role: string;
  participantId: string;
  displayName: string;
  balanceMinor: number; // positive: owed to them
  canLeaveNow: boolean;
  blockers: MembershipBlocker[];
  plan: PlanEntry[];
  pendingRequestIds: string[];
  candidates: { participantId: string; displayName: string; hasAccount: boolean }[];
  canDeleteGroup?: boolean; // the only owner, nobody else ever joined: they can delete the group instead of leaving
  othersInGroup?: number; // members besides the target, with an account (newer workers)
}

// Claimed repayments and restores are filed by the server too (with `names` and a `review.payment` block).
export type ClientRequestKind = RequestKind | 'EXPENSE_CREATE' | 'EXPENSE_RESTORE';

export interface RequestView {
  requestId: string;
  groupId: string;
  kind: ClientRequestKind;
  subjectId: string;
  requestedBy: string;
  status: RequestStatus;
  createdAt: number;
  expiresAt: number;
  resolvedAt: number | null;
  payload: {
    mode?: string; participantId?: string; targetUid?: string; method?: ResolutionMethod; entries?: { from: string; to: string; amountMinor: number }[];
    names?: Record<string, string>; balanceMinor?: number; currencyCode?: string; successorUid?: string; successorName?: string | null; review?: ReviewPayload;
    summary?: { description: string; amountMinor: number; expenseDate: string };
    // EXPENSE_CREATE: the proposed expense; EXPENSE_RESTORE: expenseId + expectedRevision. `bound`/`threshold` are the server's gating figures.
    expense?: { payerParticipantId?: string; explicitParticipantIds?: string[]; categoryId?: string; originalAmountMinor?: number; originalCurrencyCode?: string; description?: string };
    expenseId?: string; expectedRevision?: number; bound?: number; threshold?: number;
  };
  votes: { uid: string; vote: 'approve' | 'reject' | null }[];
}
export interface RequestList { approvalRequired: boolean; requests: RequestView[] }

export interface ProposeInput {
  groupId: string; targetUid: string; method: ResolutionMethod; version: number;
  recipientParticipantIds?: string[]; remainderParticipantId?: string;
}

const notConfigured = { ok: false, code: 'NOT_CONFIGURED' } as const;
const invalid = { ok: false, code: 'INVALID_ARGUMENT' } as const;

export function createMembershipActions(d: { session: SessionDeps | null; call: Call | null; groups: GroupStore; uuid: () => string }) {
  // `fn` gets the call and the caller's uid; samples and builds without a cloud never reach the server.
  function run<T>(groupId: string | null, fn: (call: Call, uid: string) => Promise<T>): Promise<CloudResult<T>> {
    const call = d.call;
    if (groupId && isSample(groupId)) return Promise.resolve(invalid);
    if (!call) return Promise.resolve(notConfigured);
    return runCloudCommand(d.session, (uid) => fn(call, uid));
  }
  const op = () => d.uuid();
  return {
    previewMembership: (groupId: string, targetUid?: string) =>
      run(groupId, async (call) => (await call(MEMBERSHIP_CALLABLES.preview, { groupId, ...(targetUid && { targetUid }) })) as MembershipPreview),

    // Leaving hides the group on this phone at once; the feed would say the same shortly.
    leaveGroup: (groupId: string, role: 'owner' | 'editor' | 'viewer') =>
      run(groupId, async (call, uid) => {
        await call(MEMBERSHIP_CALLABLES.leave, { operationId: op(), groupId });
        await d.groups.upsertMembership(uid, groupId, role, true);
      }),

    removeMember: (groupId: string, targetUid: string) =>
      run(groupId, async (call) => { await call(MEMBERSHIP_CALLABLES.remove, { operationId: op(), groupId, targetUid }); }),

    proposeResolution: (input: ProposeInput) =>
      run(input.groupId, async (call) => (await call(MEMBERSHIP_CALLABLES.propose, { operationId: op(), ...input })) as RequestView),

    // The request as it stands after this answer: an approval can leave it pending (other votes) or close it as
    // 'stale' (it no longer applies, e.g. the payer left), so callers check `status` before saying it took effect.
    respondToRequest: (requestId: string, approve: boolean) =>
      run(null, async (call) => (await call(MEMBERSHIP_CALLABLES.respond, { operationId: op(), requestId, approve })) as RequestView),

    // An owner confirms a payment for a receiver who hasn't answered in two days; same result shape as respondToRequest.
    confirmPaymentAsOwner: (requestId: string) =>
      run(null, async (call) => (await call(MEMBERSHIP_CALLABLES.confirmAsOwner, { operationId: op(), requestId })) as RequestView),

    cancelRequest: (requestId: string) =>
      run(null, async (call) => { await call(MEMBERSHIP_CALLABLES.cancel, { operationId: op(), requestId }); }),

    listRequests: (groupId: string) =>
      run(groupId, async (call) => (await call(MEMBERSHIP_CALLABLES.list, { groupId })) as RequestList),

    transferOwnership: (groupId: string, successorUid: string) =>
      run(groupId, async (call) => { await call(MEMBERSHIP_CALLABLES.transfer, { operationId: op(), groupId, successorUid }); }),

    claimOwnership: (groupId: string) =>
      run(groupId, async (call) => { await call(MEMBERSHIP_CALLABLES.claim, { operationId: op(), groupId }); }),

    setApprovalRequired: (groupId: string, enabled: boolean) =>
      run(groupId, async (call) => { await call(MEMBERSHIP_CALLABLES.approval, { groupId, enabled }); }),

    // Owner alone in the group (nobody else ever joined): deletes it on the server, then from this phone.
    // ACCESS_DENIED means the rows are already gone (a retry after a lost answer), so the phone copy still goes.
    deleteGroup: (groupId: string) =>
      run(groupId, async (call, uid) => {
        try {
          await call(MEMBERSHIP_CALLABLES.deleteGroup, { operationId: op(), groupId });
        } catch (e) {
          if ((e as { details?: { code?: unknown } } | null)?.details?.code !== 'ACCESS_DENIED') throw e;
        }
        await d.groups.removeFromPhone(uid, groupId, { discardPending: true });
        return null;
      }),

    // Owner only. The new name reaches this phone through the group feed; the server trims and bounds it.
    renameGroup: (groupId: string, name: string) =>
      run(groupId, async (call) => { await call(MEMBERSHIP_CALLABLES.rename, { groupId, name }); }),

    // The server deletes the account; the caller wipes this phone afterwards. When this is the last owner of groups other
    // people are in, nothing is deleted and `ownerless` names them: the caller asks, then retries with their IDs.
    deleteAccount: (ownerlessGroupIds: string[] = []) =>
      run(null, async (call): Promise<{ ownerless: { groupId: string; name: string }[] | null; unsettled?: { groupId: string; name: string }[] }> => {
        try {
          await call(MEMBERSHIP_CALLABLES.deleteAccount, { confirm: true, ...(ownerlessGroupIds.length && { ownerlessGroupIds }) });
          return { ownerless: null };
        } catch (e) {
          const d = (e as { details?: { code?: unknown; groups?: unknown } } | null)?.details;
          if (d?.code === 'OWNERLESS_CONFIRMATION_REQUIRED' && Array.isArray(d.groups)) return { ownerless: d.groups as { groupId: string; name: string }[] };
          // Money still open: the server names the groups so the user knows where to settle. Nothing was deleted.
          if (d?.code === 'BALANCE_NOT_ZERO' && Array.isArray(d.groups) && d.groups.length) return { ownerless: null, unsettled: d.groups as { groupId: string; name: string }[] };
          throw e;
        }
      }),
  };
}
