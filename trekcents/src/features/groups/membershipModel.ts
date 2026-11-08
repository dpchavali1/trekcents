// Pure helpers for the leave / remove / requests screens.
import type { RequestList, RequestView } from '../../data/membershipActions';
import { OWNER_CONFIRM_AFTER_MS, resolutionEntries, type AdjustmentEntry } from '../../domain/membershipCommands';
import type { PersonTotals } from '../../domain/settle';

// A person who left or was removed: they stay in history and balances but not in new expenses or splits.
export const hasLeftGroup = (p: { leftDate?: string | null }) => p.leftDate != null;

// Transfer entries for the preview, using the same maths as the server (balance moves to the recipients in equal shares).
export function transferEntries(targetParticipantId: string, balanceMinor: number, recipients: readonly string[]): AdjustmentEntry[] {
  const people = new Map<string, PersonTotals>([[targetParticipantId, { paidMinor: 0, shareMinor: 0, balanceMinor }]]);
  return resolutionEntries('TRANSFER', targetParticipantId, people, recipients).entries;
}

export const needsMyVote = (r: RequestView, uid: string | null) =>
  r.status === 'pending' && !!uid && r.votes.some((v) => v.uid === uid && v.vote === null);

export const isMine = (r: RequestView, uid: string | null) => !!uid && r.requestedBy === uid && r.status === 'pending';

// Payments someone recorded as made to this account, waiting for this account to confirm them (the server files a
// repayment by anyone but its receiver as an EXPENSE_CREATE request whose only voter is the receiver).
export interface PaymentConfirmation { requestId: string; from: string; amountMinor: number; currencyCode: string | null }
export function paymentConfirmations(list: RequestList | null, uid: string | null): PaymentConfirmation[] {
  return (list?.requests ?? []).filter((r) => r.kind === 'EXPENSE_CREATE' && !!r.payload.review?.payment && needsMyVote(r, uid))
    .map((r) => {
      const pay = r.payload.review!.payment!;
      return { requestId: r.requestId, from: pay.senderName ?? '?', amountMinor: pay.amountMinor, currencyCode: pay.currencyCode ?? null };
    });
}

// Payments between two other people whose receiver hasn't answered for OWNER_CONFIRM_AFTER_MS: an owner may confirm them.
// Mirrors worker confirmPaymentAsOwner: never the owner's own payment (filed by them or sent by their person), never one
// waiting on the owner's own vote.
export interface OwnerConfirmable { requestId: string; from: string; to: string; amountMinor: number; currencyCode: string | null }
export function ownerConfirmables(list: RequestList | null, uid: string | null, myParticipantId: string | null, now: number): OwnerConfirmable[] {
  if (!uid) return [];
  return (list?.requests ?? []).filter((r) => r.kind === 'EXPENSE_CREATE' && r.status === 'pending' && !!r.payload.review?.payment
    && r.requestedBy !== uid && r.payload.review.payment.senderParticipantId !== myParticipantId
    && !r.votes.some((v) => v.uid === uid) && r.votes.some((v) => v.vote === null)
    && now - r.createdAt >= OWNER_CONFIRM_AFTER_MS && r.expiresAt > now)
    .map((r) => {
      const pay = r.payload.review!.payment!;
      return { requestId: r.requestId, from: pay.senderName ?? '?', to: pay.receiverName ?? '?', amountMinor: pay.amountMinor, currencyCode: pay.currencyCode ?? null };
    });
}

export function requestBuckets(list: RequestList | null, uid: string | null) {
  const all = list?.requests ?? [];
  return {
    vote: all.filter((r) => needsMyVote(r, uid)),
    mine: all.filter((r) => isMine(r, uid)),
    waiting: all.filter((r) => r.status === 'pending' && !needsMyVote(r, uid) && !isMine(r, uid)),
    closed: all.filter((r) => r.status !== 'pending').sort((a, b) => (b.resolvedAt ?? b.createdAt) - (a.resolvedAt ?? a.createdAt)).slice(0, 10),
  };
}
