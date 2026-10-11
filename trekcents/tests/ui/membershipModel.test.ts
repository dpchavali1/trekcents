import type { RequestList, RequestView } from '../../src/data/membershipActions';
import { hasLeftGroup, requestBuckets, transferEntries } from '../../src/features/groups/membershipModel';

const req = (o: Partial<RequestView>): RequestView => ({
  requestId: 'r', groupId: 'g', kind: 'REMOVAL', subjectId: 's', requestedBy: 'u1', status: 'pending', createdAt: 1, expiresAt: 9, resolvedAt: null,
  payload: {}, votes: [], ...o,
});

test('transfer entries move a balance in equal shares, remainder to the lowest id', () => {
  expect(transferEntries('x', -1001, ['b', 'a'])).toEqual([
    { from: 'x', to: 'a', amountMinor: 501 },
    { from: 'x', to: 'b', amountMinor: 500 },
  ]);
  expect(transferEntries('x', 600, ['a'])).toEqual([{ from: 'a', to: 'x', amountMinor: 600 }]);
  expect(transferEntries('x', 600, [])).toEqual([]);
});

test('requests sort into needs-my-vote, mine, waiting and recent closed', () => {
  const list: RequestList = {
    approvalRequired: true,
    requests: [
      req({ requestId: 'vote', requestedBy: 'u2', votes: [{ uid: 'u1', vote: null }] }),
      req({ requestId: 'mine', votes: [{ uid: 'u2', vote: null }] }),
      req({ requestId: 'wait', requestedBy: 'u2', votes: [{ uid: 'u1', vote: 'approve' }, { uid: 'u3', vote: null }] }),
      req({ requestId: 'done', status: 'approved', resolvedAt: 5 }),
    ],
  };
  const b = requestBuckets(list, 'u1');
  expect([b.vote, b.mine, b.waiting, b.closed].map((x) => x.map((r) => r.requestId))).toEqual([['vote'], ['mine'], ['wait'], ['done']]);
  expect(requestBuckets(null, 'u1').vote).toEqual([]);
});

test('former members are recognised by leftDate', () => {
  expect(hasLeftGroup({ leftDate: '2026-10-05' })).toBe(true);
  expect(hasLeftGroup({})).toBe(false);
});
