// The list row's specific reason instead of a generic red "Needs attention" (11-11 user report: payments sent for
// confirmation, and ones refused because the receiver hadn't joined, all looked like the same failure).
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import { attentionDetail } from '../../src/features/expenses/ExpenseList';
import type { ParticipantDoc } from '../../src/domain/schema';

const people = [
  { participantId: 'pA', displayName: 'Asha', claimedByUid: 'uA' },
  { participantId: 'pB', displayName: 'Balu', claimedByUid: 'uB' },
  { participantId: 'pC', displayName: 'Chitra' }, // hasn't joined
] as unknown as ParticipantDoc[];
const name = (id?: string) => people.find((p) => p.participantId === id)?.displayName ?? '?';
const payment = (to: string) => ({ payerParticipantId: 'pB', explicitParticipantIds: [to], categoryId: 'settlement' });
const row = (attentionCode: string | null, expense: object, status = 'NEEDS_ATTENTION') =>
  ({ status, attentionCode, expense }) as unknown as Parameters<typeof attentionDetail>[0];

test('a payment sent for confirmation is waiting, not failed, and names who it waits for', () => {
  expect(attentionDetail(row('APPROVAL_SENT', payment('pA')), people, name)).toEqual({ text: 'Waiting for Asha', tone: 'waiting' });
  expect(attentionDetail(row('APPROVAL_SENT', payment('pC')), people, name)).toEqual({ text: 'Waiting for a group owner', tone: 'waiting' });
  expect(attentionDetail(row('APPROVAL_SENT', { payerParticipantId: 'pA', explicitParticipantIds: ['pA', 'pB'], categoryId: 'food' }), people, name))
    .toEqual({ text: 'Waiting for approval', tone: 'waiting' });
});

test('refusals say why', () => {
  expect(attentionDetail(row('UNLINKED_CONSENT_REQUIRED', payment('pC')), people, name)).toEqual({ text: "Chitra hasn't joined", tone: 'bad' });
  expect(attentionDetail(row('RECEIVER_LEFT', payment('pA')), people, name)).toEqual({ text: 'Asha left the group', tone: 'bad' });
});

test('anything else keeps the generic badge', () => {
  expect(attentionDetail(row('CONFLICT', payment('pA')), people, name)).toBeNull();
  expect(attentionDetail(row(null, payment('pA')), people, name)).toBeNull();
  expect(attentionDetail(row('APPROVAL_SENT', payment('pA'), 'WAITING'), people, name)).toBeNull();
});
