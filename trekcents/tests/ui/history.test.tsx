// Accountability in the group screen: "Which one is you?", the "Edited by" marker, an expense's History,
// and restoring a delete from the group's Activity. The server is a fake `call`.
import { makeApp } from './testApp';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import type { MemberLink } from '../../src/data/groupActions';
import type { HistoryEntry } from '../../src/domain/history';
import type { ExpenseDoc, ParticipantDoc } from '../../src/domain/schema';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

// The harness clock (tests/data/harness.ts testDeps) starts here.
const NOW = 1_000_000;
const doc = (id: string, amount: number, more: Partial<ExpenseDoc> = {}): ExpenseDoc => ({
  ...expenseInput(id, amount), schemaVersion: 2, createdByUid: 'u2', createdAt: 0, clientOperationId: 'op',
  revision: 1, updatedAt: 0, updatedByUid: 'u2', ...more,
});
const person = (id: string, more: Partial<ParticipantDoc>): ParticipantDoc => ({
  participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more,
});

function fakeServer(history: HistoryEntry[] = [], restored?: ExpenseDoc, onCall?: (name: string, data: any) => Promise<unknown>, members: MemberLink[] = []) {
  const calls: { name: string; data: any }[] = [];
  const call = async (name: string, data: unknown) => {
    calls.push({ name, data });
    const answer = await onCall?.(name, data);
    if (answer !== undefined) return answer;
    if (name === 'v2ListMembers') return { claimApproval: true, members };
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] }; // settlementRequests is on: the group reads its incoming requests
    if (name === 'v2GetHistory') return { entries: history, hasMore: false };
    if (name === 'v2RestoreExpense') return { revision: restored!.revision, doc: restored };
    return { revision: 2, doc: {} };
  };
  return { calls, call };
}

describe('Which one is you?', () => {
  test('a member who has not linked picks their name, which is sent to the server', async () => {
    // The feed's copy of B, claimed by this account, lands before the screen re-reads.
    const holder: { h?: Awaited<ReturnType<typeof makeApp>> } = {};
    const server = fakeServer([], undefined, async (name) => {
      if (name === 'v2LinkSelf') await holder.h!.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u1' }));
    });
    const h = (holder.h = await makeApp({ call: server.call, role: 'editor' }));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    expect(await screen.findByText('Which one is you?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'I’m B' }));
    expect(server.calls.filter((c) => !['v2ListRequests', 'v2ListMembers', 'v2ListSettlementRequests'].includes(c.name))).toEqual([{ name: 'v2LinkSelf', data: expect.objectContaining({ groupId: 'g1', participantId: 'b' }) }]);
    // B is now this account: the question goes away and People says "(you)".
    await user.press(screen.getByRole('button', { name: 'People (2)' }));
    expect(await screen.findByText('B (you)')).toBeOnTheScreen();
    expect(screen.queryByText('Which one is you?')).not.toBeOnTheScreen();
  });

  test('"Not in this list" stops asking on this phone', async () => {
    const h = await makeApp({ call: fakeServer().call });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByRole('button', { name: 'Not in this list' }));
    expect(screen.queryByText('Which one is you?')).not.toBeOnTheScreen();
    expect(await h.app.groups.whoAskDismissed('u1', 'g1')).toBe(true);
  });
});

describe('pending claims (owner approval)', () => {
  const member = (uid: string, more: Partial<MemberLink> = {}): MemberLink =>
    ({ uid, role: 'editor', joinedAt: Date.UTC(2026, 9, 3, 6), linkedParticipantId: null, pendingParticipantId: null, ...more });
  const access = (more: object) => ({ revision: 2, doc: { uid: 'u1', role: 'editor', joinedAt: 0, revision: 2, updatedAt: 0, updatedByUid: 'u1', ...more } });
  const relevant = (calls: { name: string; data: any }[]) => calls.filter((c) => !/^v2List/.test(c.name));

  test('a member\'s pick waits for the owner, says so, and can be cancelled', async () => {
    let pending: string | null = null;
    const server = fakeServer([], undefined, async (name, data) => {
      if (name === 'v2ListMembers') return { claimApproval: true, members: [member('u1', { pendingParticipantId: pending })] };
      if (name === 'v2LinkSelf') {
        pending = data.participantId;
        return access(pending ? { pendingParticipantId: pending } : {});
      }
    });
    const h = await makeApp({ call: server.call, role: 'editor' });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    await user.press(await screen.findByRole('button', { name: 'I’m B' }));
    expect(await screen.findByText('Waiting for the owner to confirm you’re B.')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'People (2)' }));
    expect(await screen.findByText('Waiting for the owner to confirm this is you.')).toBeOnTheScreen();
    expect(screen.queryByTestId('person-b-link')).not.toBeOnTheScreen();
    await user.press(screen.getByTestId('person-b-cancel-claim'));
    expect(relevant(server.calls).map((c) => c.data.participantId)).toEqual(['b', null]);
    expect(screen.queryByText('Waiting for the owner to confirm this is you.')).not.toBeOnTheScreen();
  });

  test('a claim still waiting from an earlier visit is shown when the group opens', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { pendingParticipantId: 'b' })]);
    const h = await makeApp({ call: server.call, role: 'editor' });
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByText('Waiting for the owner to confirm you’re B.')).toBeOnTheScreen();
    expect(screen.queryByText('Which one is you?')).not.toBeOnTheScreen();
  });

  test('the owner is told who is waiting and approves by the claimant\'s own person, never their login', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { role: 'owner' }), member('u2', { linkedParticipantId: 'a', pendingParticipantId: 'b' })]);
    const h = await makeApp({ call: server.call });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    expect(await screen.findByText('1 person is waiting for you to confirm who they are')).toBeOnTheScreen();
    await user.press(screen.getByTestId('claims-review'));
    expect(await screen.findByText('A says they are B.')).toBeOnTheScreen();
    expect(screen.getByText('Joined the group 3 Oct 2026.')).toBeOnTheScreen(); // review 11-12 #6: the join day always shows
    expect(screen.queryByText(/u2/)).not.toBeOnTheScreen();
    await user.press(screen.getByTestId('person-b-approve-u2'));
    expect(relevant(server.calls)).toEqual([{ name: 'v2ResolveClaim', data: expect.objectContaining({ groupId: 'g1', targetUid: 'u2', approve: true }) }]);
  });

  test('a claimant not yet linked to anyone is described by when they joined, and can be rejected', async () => {
    const server = fakeServer([], undefined, undefined, [member('u2', { pendingParticipantId: 'b' })]);
    const h = await makeApp({ call: server.call });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('claims-review'));
    expect(await screen.findByText('A member who joined 3 Oct 2026 says they are B.')).toBeOnTheScreen();
    await user.press(screen.getByTestId('person-b-reject-u2'));
    expect(relevant(server.calls)).toEqual([{ name: 'v2ResolveClaim', data: expect.objectContaining({ targetUid: 'u2', approve: false }) }]);
  });

  test('viewers are not asked who they are and get no "This is me"', async () => {
    const h = await makeApp({ call: fakeServer().call, role: 'viewer' });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByRole('button', { name: 'People (2)' }));
    expect(await screen.findByTestId('people-sheet')).toBeOnTheScreen();
    expect(screen.queryByTestId('person-b-link')).not.toBeOnTheScreen();
    expect(screen.queryByText('Which one is you?')).not.toBeOnTheScreen();
  });
});

describe('owner proposals (the member accepts)', () => {
  const member = (uid: string, more: Partial<MemberLink> = {}): MemberLink =>
    ({ uid, role: 'editor', joinedAt: Date.UTC(2026, 9, 3, 6), linkedParticipantId: null, pendingParticipantId: null, ...more });
  const relevant = (calls: { name: string; data: any }[]) => calls.filter((c) => !/^v2List/.test(c.name));

  test('a member is asked about the owner\'s proposal and accepts it by saying "this is me"', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { pendingParticipantId: 'b', pendingProposedBy: 'u0' })]);
    const h = await makeApp({ call: server.call, role: 'editor' });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByText('The owner says you are B. Is that right?')).toBeOnTheScreen();
    expect(screen.queryByText('Waiting for the owner to confirm you’re B.')).not.toBeOnTheScreen();
    await user.press(screen.getByTestId('who-accept'));
    expect(relevant(server.calls)).toEqual([{ name: 'v2LinkSelf', data: expect.objectContaining({ groupId: 'g1', participantId: 'b' }) }]);
  });

  test('a viewer can decline from People, which keeps their current link (none)', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { role: 'viewer', pendingParticipantId: 'b', pendingProposedBy: 'u0' })]);
    const h = await makeApp({ call: server.call, role: 'viewer' });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('who-proposed')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'People (2)' }));
    await user.press(await screen.findByTestId('person-b-decline'));
    expect(relevant(server.calls)).toEqual([{ name: 'v2LinkSelf', data: expect.objectContaining({ participantId: null }) }]);
  });

  test('a viewer whose person-specific invite filed a claim sees it waiting and can cancel it', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { role: 'viewer', pendingParticipantId: 'b' })]);
    const h = await makeApp({ call: server.call, role: 'viewer' });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByText('Waiting for the owner to confirm you’re B.')).toBeOnTheScreen();
    await user.press(screen.getByTestId('who-cancel'));
    expect(relevant(server.calls)).toEqual([{ name: 'v2LinkSelf', data: expect.objectContaining({ participantId: null }) }]);
  });

  test('the owner is not asked to approve their own proposal', async () => {
    const server = fakeServer([], undefined, undefined, [member('u1', { role: 'owner' }), member('u2', { pendingParticipantId: 'b', pendingProposedBy: 'u1' })]);
    const h = await makeApp({ call: server.call });
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(await screen.findByRole('button', { name: /^People \(/ })).toBeOnTheScreen();
    expect(screen.queryByTestId('claims-review')).not.toBeOnTheScreen();
  });
});

describe('expense history', () => {
  test('a changed expense says who changed it, and its History shows each field before and after', async () => {
    const before = doc('e1', 1000);
    const after = doc('e1', 1500, { description: 'Taxi', revision: 2, updatedByUid: 'u3', updatedAt: NOW - 5 * 60_000 });
    const server = fakeServer([
      { id: 2, type: 'EXPENSE_UPDATED', actorUid: 'u3', at: NOW - 5 * 60_000, expenseId: 'e1', before, after },
      { id: 1, type: 'EXPENSE_CREATED', actorUid: 'u2', at: NOW - 60 * 60_000, expenseId: 'e1', after: before },
    ]);
    const h = await makeApp({ call: server.call });
    await h.app.repo.upsertServerParticipant('g1', person('a', { claimedByUid: 'u1' }));
    await h.app.repo.upsertServerParticipant('g1', person('b', { claimedByUid: 'u3' }));
    await h.app.repo.upsertServerExpense(after);
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await screen.findByTestId('expense-e1');

    // "Edited by" rides on the meta line (batch 7), not a line of its own.
    expect(await screen.findByTestId('expense-edited-e1')).toHaveTextContent('· Edited by B');
    await user.press(screen.getByTestId('expense-e1'));
    expect(screen.getByTestId('expense-authorship')).toHaveTextContent('Added by A member · last changed by B, 5 min ago');
    await user.press(screen.getByRole('button', { name: 'History' }));
    const sheet = await screen.findByTestId('history-sheet');
    expect(await within(sheet).findByText('B changed “Taxi”')).toBeOnTheScreen();
    expect(within(sheet).getByText('Description: “Dinner” → “Taxi”')).toBeOnTheScreen();
    expect(within(sheet).getByText(/^Amount: .*10\.00 → .*15\.00$/)).toBeOnTheScreen();
    expect(within(sheet).getByText('A member added “Dinner”')).toBeOnTheScreen();
    expect(server.calls.at(-1)).toEqual({ name: 'v2GetHistory', data: { groupId: 'g1', expenseId: 'e1' } });
  });

  test('a deleted expense can be restored from the group Activity, and then shows again', async () => {
    const deleted = doc('e1', 1000, { revision: 2, deletedAt: 5, updatedByUid: 'u2' });
    const restored = doc('e1', 1000, { revision: 3, deletedAt: null, updatedByUid: 'u1' });
    const server = fakeServer([
      { id: 9, type: 'EXPENSE_DELETED', actorUid: 'u2', at: NOW, expenseId: 'e1', before: doc('e1', 1000), after: { revision: 2, deletedAt: 5 } },
    ], restored);
    const h = await makeApp({ call: server.call });
    await h.app.repo.upsertServerExpense(deleted);
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    expect(screen.queryByTestId('expense-e1')).not.toBeOnTheScreen();

    await user.press(await screen.findByRole('button', { name: 'Activity' }));
    await user.press(await screen.findByRole('button', { name: 'Restore expense' }));
    expect(server.calls.find((c) => c.name === 'v2RestoreExpense')?.data).toEqual(expect.objectContaining({ groupId: 'g1', expenseId: 'e1', expectedRevision: 2 }));
    await user.press(screen.getByRole('button', { name: 'Close' }));
    await screen.findByTestId('expense-e1');
    expect(await screen.findByTestId('expense-e1')).toBeOnTheScreen();
  });

  test('a restore that is sent for approval shows a notice, not an error', async () => {
    const server = fakeServer([
      { id: 9, type: 'EXPENSE_DELETED', actorUid: 'u2', at: NOW, expenseId: 'e1', before: doc('e1', 1000), after: { revision: 2, deletedAt: 5 } },
    ]);
    const base = server.call;
    const call = async (name: string, data: unknown) => {
      if (name === 'v2RestoreExpense') throw Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'APPROVAL_REQUIRED', requestId: 'r1' } });
      return base(name, data);
    };
    const h = await makeApp({ call });
    await h.app.repo.upsertServerExpense(doc('e1', 1000, { revision: 2, deletedAt: 5 }));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByRole('button', { name: 'Activity' }));
    await user.press(await screen.findByRole('button', { name: 'Restore expense' }));
    expect(await screen.findByText('Sent for approval. It will be restored once everyone agrees.')).toBeOnTheScreen();
    expect(screen.queryByText('This group needs everyone affected to approve this change.')).not.toBeOnTheScreen();
  });

  test('a repayment restore names the receiver who has to confirm', async () => {
    const server = fakeServer([
      { id: 9, type: 'EXPENSE_DELETED', actorUid: 'u2', at: NOW, expenseId: 'e1', before: doc('e1', 1000), after: { revision: 2, deletedAt: 5 } },
    ]);
    const base = server.call;
    const call = async (name: string, data: unknown) => {
      if (name === 'v2RestoreExpense') throw Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'APPROVAL_REQUIRED' } });
      return base(name, data);
    };
    const h = await makeApp({ call });
    await h.app.repo.upsertServerExpense(doc('e1', 1000, { revision: 2, deletedAt: 5, categoryId: 'settlement', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b'] }));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByRole('button', { name: 'Activity' }));
    await user.press(await screen.findByRole('button', { name: 'Restore expense' }));
    expect(await screen.findByText('Sent for approval. This payment will be restored once B confirms.')).toBeOnTheScreen();
  });

  test('viewers see Activity but cannot restore', async () => {
    const server = fakeServer([
      { id: 9, type: 'EXPENSE_DELETED', actorUid: 'u2', at: NOW, expenseId: 'e1', before: doc('e1', 1000), after: { revision: 2, deletedAt: 5 } },
    ]);
    const h = await makeApp({ call: server.call, role: 'viewer' });
    await h.app.repo.upsertServerExpense(doc('e1', 1000, { revision: 2, deletedAt: 5 }));
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByRole('button', { name: 'Activity' }));
    expect(await screen.findByText('A member deleted “Dinner”')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Restore expense' })).not.toBeOnTheScreen();
  });
});
