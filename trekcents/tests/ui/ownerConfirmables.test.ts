// Which pending payments a group owner may confirm for an unresponsive receiver (mirrors worker confirmPaymentAsOwner).
import type { RequestList, RequestView } from '../../src/data/membershipActions';
import { OWNER_CONFIRM_AFTER_MS } from '../../src/domain/membershipCommands';
import { ownerConfirmables } from '../../src/features/groups/membershipModel';

const now = 10 * 24 * 3600_000;
const old = now - OWNER_CONFIRM_AFTER_MS - 1;
const req = (id: string, more: Partial<RequestView> & { sender?: string } = {}): RequestView => ({
  requestId: id, groupId: 'g', kind: 'EXPENSE_CREATE', subjectId: id, requestedBy: 'bob', status: 'pending',
  createdAt: old, expiresAt: now + 1000, resolvedAt: null,
  payload: { review: { payment: { senderName: 'Bala', receiverName: 'Chitra', senderParticipantId: more.sender ?? 'pB', receiverParticipantId: 'pC',
    expenseDate: '2026-11-01', amountMinor: 500, currencyCode: 'INR' } } },
  votes: [{ uid: 'carol', vote: null }],
  ...more,
} as RequestView);
const list = (...requests: RequestView[]) => ({ approvalRequired: false, requests }) as RequestList;
const ids = (l: RequestList) => ownerConfirmables(l, 'alice', 'pA', now).map((c) => c.requestId);

test('offers a two-day-old payment between two other people', () => {
  expect(ownerConfirmables(list(req('r1')), 'alice', 'pA', now)).toEqual([{ requestId: 'r1', from: 'Bala', to: 'Chitra', amountMinor: 500, currencyCode: 'INR' }]);
});

test('leaves out fresh, closed, expired, own and own-vote payments', () => {
  expect(ids(list(
    req('fresh', { createdAt: now - 1000 }),
    req('closed', { status: 'approved' }),
    req('expired', { expiresAt: now }),
    req('filedByMe', { requestedBy: 'alice' }),
    req('sentByMe', { sender: 'pA' }),
    req('toMe', { votes: [{ uid: 'alice', vote: null }] } as Partial<RequestView>),
    req('answered', { votes: [{ uid: 'carol', vote: 'approve' }] } as Partial<RequestView>),
    req('notPayment', { payload: {} }),
  ))).toEqual([]);
  expect(ownerConfirmables(list(req('r1')), null, null, now)).toEqual([]);
});
