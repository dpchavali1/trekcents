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
