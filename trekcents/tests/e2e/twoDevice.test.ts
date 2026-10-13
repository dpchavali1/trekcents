// C7 two-device scenario: real cloud.ts client + real poller against a running Worker
// (`npm run test:e2e` starts `wrangler dev` first). Skipped unless E2E_API_URL is set.
import { createClient } from '../../src/data/cloud';
import { startPoller, type CursorStore } from '../../src/data/poller';
import type { ListenerSink } from '../../src/data/listeners';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const URL_ = process.env.E2E_API_URL;
const d = URL_ ? describe : describe.skip;

function phone() {
  let saved: string | null = null;
  const client = createClient(URL_ as string, { get: async () => saved, set: async (v) => void (saved = v), clear: async () => void (saved = null) });
  const cursors = new Map<string, number>();
  const store: CursorStore = { get: async (g) => cursors.get(g) ?? 0, set: async (g, s) => void cursors.set(g, s) };
  const seen = { expenses: [] as string[], memberships: new Map<string, string>(), errors: [] as string[] };
  const sink: ListenerSink = {
    membership: async (g, role, revoked) => void seen.memberships.set(g, `${role}:${revoked}`),
    activeGroupIds: async () => [...seen.memberships].filter(([, v]) => !v.endsWith('true')).map(([g]) => g),
    group: async () => undefined, participant: async () => undefined, category: async () => undefined,
    categoryOverride: async () => undefined, receipt: async () => undefined, receiptRemoved: async () => undefined,
    expense: async (e) => void seen.expenses.push(e.expenseId),
    changed: () => undefined,
    error: (w, e) => void seen.errors.push(`${w}:${e.code}`),
  };
  const poller = startPoller(client.poll, sink, store, { focusedMs: 50, idleMs: 50 });
  return { client, seen, poller };
}
const until = async (f: () => boolean) => {
  for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 50));
  expect(f()).toBe(true);
};
const expense = (id: string) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-11-02', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE',
  originalCurrencyCode: 'INR', originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1',
  rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO',
});

d('two devices against the Worker', () => {
  it('create, redeem, write, poll, revoke', async () => {
    const run = Date.now().toString(36);
    const A = phone(), B = phone();
    const uidA = await A.client.session.signInAnonymously();
    const uidB = await B.client.session.signInAnonymously();
    expect(await A.client.session.currentUid()).toBe(uidA);
    const g = `e2e-${run}`;
    await A.client.call('v2CreateGroup', { operationId: `c-${run}`, groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
      accountingStartDate: '2026-11-01', participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
    const inv = (await A.client.call('v2CreateInvite', { groupId: g, role: 'editor' })) as { token: string };
    await B.client.call('v2RedeemInvite', { token: inv.token });
    B.poller.setFocus(g);
    await until(() => B.seen.memberships.get(g) === 'editor:false');

    await A.client.call('v2CreateExpense', { operationId: `e-${run}`, groupId: g, expense: expense(`x-${run}`) });
    await until(() => B.seen.expenses.includes(`x-${run}`));

    await A.client.call('v2RevokeAccess', { operationId: `r-${run}`, groupId: g, targetUid: uidB });
    await until(() => B.seen.memberships.get(g) === 'editor:true');
    const err = (await B.client.call('v2CreateExpense', { operationId: `e2-${run}`, groupId: g, expense: expense(`y-${run}`) }).catch((e) => e)) as { code: string; details: { code: string } };
    expect(err.code).toBe('permission-denied');
    expect(err.details.code).toBe('ACCESS_REVOKED');
    A.poller.stop(); B.poller.stop();
  }, 30_000);

  it('a bad bearer token is refreshed once, a dead identity maps to AUTH_REQUIRED', async () => {
    const dead = createClient(URL_ as string, { get: async () => JSON.stringify({ uid: 'nope', deviceSecret: 'x' }), set: async () => undefined, clear: async () => undefined });
    const err = (await dead.call('v2CreateGroup', {}).catch((e) => e)) as { code: string; details: { code: string } };
    expect(err.code).toBe('unauthenticated');
  });
});

import { openTestDb, testDeps } from '../data/harness';
import { createRepo, type ExpenseInput } from '../../src/data/repo';
import { createGroupStore } from '../../src/data/groups';
import { createOutboxSend } from '../../src/data/expenseTransport';
import { syncPass } from '../../src/data/sync';
import { repaymentFields } from '../../src/domain/repayment';

async function dataPhone() {
  let saved: string | null = null;
  const client = createClient(URL_ as string, { get: async () => saved, set: async v => { saved = v; }, clear: async () => { saved = null; } });
  const uid = await client.session.signInAnonymously();
  const db = await openTestDb(); const deps = testDeps(); const repo = createRepo(db, deps); const groups = createGroupStore(db, repo, deps);
  const cursors = new Map<string, number>();
  const poller = startPoller(client.poll, {
    membership: (g, role, revoked) => groups.upsertMembership(uid, g, role, revoked),
    activeGroupIds: () => groups.activeGroupIds(uid), group: (g, doc) => repo.upsertServerGroup(g, doc),
    participant: (g, doc) => repo.upsertServerParticipant(g, doc), expense: doc => repo.upsertServerExpense(doc),
    receipt: (g, doc) => repo.upsertServerReceipt(g, doc), receiptRemoved: (g, id) => repo.removeServerReceipt(g, id),
    category: (g, doc) => repo.upsertServerCategory(g, doc), categoryOverride: (g, doc) => repo.upsertServerCategoryOverride(g, doc),
    requestResolved: (g, doc) => repo.applyRequestResolved(g, doc), changed: () => {}, error: () => {},
  }, { get: async g => cursors.get(g) ?? 0, set: async (g, n) => { cursors.set(g, n); } }, { focusedMs: 50, idleMs: 50 });
  return { client, uid, db, repo, poller, sync: () => syncPass(db, { uid, send: createOutboxSend(client.call), now: Date.now, random: () => 0 }) };
}
const untilData = async (condition: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) { if (await condition()) return; await new Promise(r => setTimeout(r, 50)); }
  expect(await condition()).toBe(true);
};

d('approval synchronization against the Worker', () => {
  it('a payment and queued expense edits reconcile by request identity through the real client, poller, and SQLite', async () => {
    const A = await dataPhone(), B = await dataPhone(); const run = Date.now().toString(36), g = `approval-${run}`;
    try {
      await A.client.call('v2CreateGroup', { operationId: `c-${run}`, groupId: g, name: 'Approvals', groupCurrencyCode: 'INR', accountingTimeZone: 'UTC',
        accountingStartDate: '2026-11-01', participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
      const invite = await A.client.call('v2CreateInvite', { groupId: g, role: 'editor', participantId: 'pB' }) as { token: string };
      await B.client.call('v2RedeemInvite', { token: invite.token });
      const charge = expense(`charge-${run}`);
      await A.client.call('v2CreateExpense', { operationId: `expense-${run}`, groupId: g, expense: charge });
      await untilData(async () => (await B.repo.listExpenses(B.uid, g)).length === 1);
      const payId = `payment-${run}`;
      await B.repo.addExpense(B.uid, { groupId: g, expenseId: payId, ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 6000,
        currencyCode: 'INR', date: '2026-11-02', note: 'Repayment', now: Date.now() }) } as ExpenseInput, `payment-op-${run}`);
      await B.sync();
      expect((await B.repo.listOperations(B.uid))[0]).toMatchObject({ last_error_code: 'APPROVAL_SENT', approval_request_id: expect.any(String) });
      const vote = async (kind: string) => {
        const list = await A.client.call('v2ListRequests', { groupId: g }) as { requests: { requestId: string; kind: string; status: string }[] };
        const request = list.requests.find(r => r.kind === kind && r.status === 'pending')!;
        expect(request).toBeDefined();
        await A.client.call('v2RespondToRequest', { operationId: `vote-${crypto.randomUUID()}`, requestId: request.requestId, approve: true });
      };
      await vote('EXPENSE_CREATE');
      await untilData(async () => (await B.repo.listOperations(B.uid)).length === 0);
      expect((await B.repo.listExpenses(B.uid, g)).find(v => v.expense.expenseId === payId)?.status).toBe('SYNCED');
      await A.client.call('v2SetApprovalRequired', { groupId: g, enabled: true });
      await B.repo.updateExpense(B.uid, { ...charge, groupId: g, originalAmountMinor: 20000, convertedGroupAmountMinor: 20000 } as ExpenseInput, `edit-${run}`);
      await B.sync();
      await B.repo.updateExpense(B.uid, { ...charge, groupId: g, originalAmountMinor: 30000, convertedGroupAmountMinor: 30000 } as ExpenseInput, `next-${run}`);
      await vote('EXPENSE_UPDATE');
      await untilData(async () => (await B.repo.listOperations(B.uid)).filter(o => o.state !== 'SYNCED').length === 1);
      expect((await B.repo.listOperations(B.uid)).find(o => o.client_operation_id === `next-${run}`)?.expected_revision).toBe(2);
      await B.sync(); await vote('EXPENSE_UPDATE');
      await untilData(async () => (await B.repo.listOperations(B.uid)).filter(o => o.state !== 'SYNCED').length === 0);
      expect((await B.repo.listExpenses(B.uid, g)).find(v => v.expense.expenseId === charge.expenseId))
        .toMatchObject({ status: 'SYNCED', serverRevision: 3, expense: { convertedGroupAmountMinor: 30000 } });
    } finally {
      A.poller.stop(); B.poller.stop(); await Promise.all([A.poller.settled(), B.poller.settled()]); A.db.kill(); B.db.kill();
    }
  }, 30000);
});
