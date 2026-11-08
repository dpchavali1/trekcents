// In-app settlement requests (spec 11.2): informational rows, owner/editor to send, recipient or sender to dismiss, off unless FEATURES_ON.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createExpense } from '../src/expenses';
import { repaymentFields } from '../../src/domain/repayment';
import { createSettlementRequest, dismissSettlementRequest, listSettlementRequests } from '../src/settlementRequests';
import { MAX_OPEN_REQUESTS_PER_GROUP } from '../../src/domain/settlementRequestCommands';
import { raceBeforeWrite } from './race';

let n = Math.floor(Math.random() * 1e7);
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const json = (await r.json()) as any;
  return { status: r.status, data: json.data, code: json.error?.details?.code as string | undefined };
}
const op = () => `op-${++n}`;
const row = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).first<any>());
const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));
const on = { ...env, FEATURES_ON: 'settlementRequests' };

async function join(alice: User, g: string, role: 'editor' | 'viewer', link?: string) {
  const u = await user();
  const inv = await call(alice, 'v2CreateInvite', { groupId: g, role });
  await call(u, 'v2RedeemInvite', { token: inv.data.token });
  if (link) {
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: link });
    await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: link }); // accepts the owner's proposal
  }
  return u;
}
// Alice (owner) is pA; Bob (editor) is pB; Cara is a viewer; pC has no account on a phone.
async function trip() {
  const alice = await user(); const g = `sr-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }, { participantId: 'pC', displayName: 'C' }], creatorParticipantId: 'pA' });
  const bob = await join(alice, g, 'editor', 'pB');
  const cara = await join(alice, g, 'viewer');
  return { alice, bob, cara, g };
}
const body = (g: string, more: object = {}) => ({ operationId: op(), groupId: g, fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 4250, currencyCode: 'INR', ...more });

describe('settlement requests', () => {
  it('are refused unless FEATURES_ON names settlementRequests (and FEATURES_OFF wins)', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateSettlementRequest', body(g))).code).toBe('INVALID_ARGUMENT');
    expect((await call(alice, 'v2ListSettlementRequests', {})).code).toBe('INVALID_ARGUMENT');
    expect(await errorCode(createSettlementRequest({ ...on, FEATURES_OFF: 'settlementRequests' }, alice.uid, body(g), 1))).toBe('INVALID_ARGUMENT');
  });

  it('are informational: stored, replayed, listed to both sides, with no change-feed row or expense', async () => {
    const { alice, bob, g } = await trip();
    const before = await row('SELECT next_seq s FROM groups WHERE group_id = ?', g);
    const expenses = await row('SELECT COUNT(*) c FROM expenses WHERE group_id = ?', g);
    const b = body(g);
    const a = await createSettlementRequest(on, alice.uid, b, 10);
    expect(a.doc).toMatchObject({ requestId: b.operationId, fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 4250, currencyCode: 'INR', status: 'OPEN' });
    expect(await createSettlementRequest(on, alice.uid, b, 11)).toEqual(a);
    expect(await errorCode(createSettlementRequest(on, alice.uid, { ...b, amountMinor: 1 }, 12))).toBe('OPERATION_REUSED');
    expect((await row('SELECT COUNT(*) c FROM settlement_requests WHERE group_id = ?', g)).c).toBe(1);
    expect((await listSettlementRequests(on, bob.uid, {})).incoming.map((r) => r.requestId)).toEqual([b.operationId]);
    expect((await listSettlementRequests(on, alice.uid, {})).sent.map((r) => r.requestId)).toEqual([b.operationId]);
    expect((await listSettlementRequests(on, alice.uid, {})).incoming).toEqual([]);
    expect(await row('SELECT next_seq s FROM groups WHERE group_id = ?', g)).toEqual(before);
    expect(await row('SELECT COUNT(*) c FROM expenses WHERE group_id = ?', g)).toEqual(expenses);
  });

  it('enforces roles and ownership of the ask', async () => {
    const { alice, bob, cara, g } = await trip();
    const stranger = await user();
    expect(await errorCode(createSettlementRequest(on, cara.uid, body(g), 1))).toBe('ROLE_FORBIDDEN'); // viewer
    expect(await errorCode(createSettlementRequest(on, stranger.uid, body(g), 1))).toBe('ACCESS_DENIED');
    // Bob may not ask in Alice's name, nor for a payment owed to somebody else.
    expect(await errorCode(createSettlementRequest(on, bob.uid, body(g), 1))).toBe('ROLE_FORBIDDEN');
    // The person who owes must be on their own phone; pC is not.
    expect(await errorCode(createSettlementRequest(on, alice.uid, body(g, { fromParticipantId: 'pC' }), 1))).toBe('NO_RECIPIENT');
    expect(await errorCode(createSettlementRequest(on, alice.uid, body(g, { currencyCode: 'USD' }), 1))).toBe('INVALID_ARGUMENT');
    for (const bad of [{ amountMinor: 0 }, { amountMinor: 1.5 }, { amountMinor: -3 }, { fromParticipantId: 'pA' }, { extra: 1 }]) {
      expect(await errorCode(createSettlementRequest(on, alice.uid, body(g, bad), 1))).toBe('INVALID_ARGUMENT');
    }
    expect((await row('SELECT COUNT(*) c FROM settlement_requests WHERE group_id = ?', g)).c).toBe(0);
  });

  it('a newer request for the same pair supersedes the older one', async () => {
    const { alice, bob, g } = await trip();
    const first = await createSettlementRequest(on, alice.uid, body(g), 10);
    const second = await createSettlementRequest(on, alice.uid, body(g, { amountMinor: 5000 }), 20);
    expect((await row('SELECT status s FROM settlement_requests WHERE request_id = ?', first.doc.requestId)).s).toBe('SUPERSEDED');
    expect((await listSettlementRequests(on, bob.uid, {})).incoming.map((r) => r.requestId)).toEqual([second.doc.requestId]);
  });

  it('can be dismissed by the recipient or sender only, idempotently, and never touches balances', async () => {
    const { alice, bob, cara, g } = await trip();
    const r = await createSettlementRequest(on, alice.uid, body(g), 10);
    const d = { operationId: op(), groupId: g, requestId: r.doc.requestId };
    expect(await errorCode(dismissSettlementRequest(on, cara.uid, d, 11))).toBe('INVALID_ARGUMENT'); // viewer who is neither side: unknown request
    expect((await dismissSettlementRequest(on, bob.uid, d, 12)).doc.status).toBe('DISMISSED');
    expect((await dismissSettlementRequest(on, bob.uid, d, 13)).doc.status).toBe('DISMISSED'); // replay
    expect((await dismissSettlementRequest(on, alice.uid, { ...d, operationId: op() }, 14)).doc.status).toBe('DISMISSED'); // already closed
    expect((await listSettlementRequests(on, bob.uid, {})).incoming).toEqual([]);
    expect(await row('SELECT COUNT(*) c FROM expenses WHERE group_id = ?', g)).toMatchObject({ c: 0 });
  });

  it('race: the debtor is unlinked between the read and the write, so nothing is addressed to their old account', async () => {
    const { alice, bob, g } = await trip();
    const racing = raceBeforeWrite(on, () => call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: null }));
    expect(await errorCode(createSettlementRequest(racing, alice.uid, body(g), 10))).toBe('NO_RECIPIENT');
    expect(await row('SELECT COUNT(*) c FROM settlement_requests WHERE group_id = ?', g)).toMatchObject({ c: 0 });
  });

  it('race: another request fills the group to the cap between the read and the write, so this one is refused', async () => {
    const { alice, g } = await trip();
    const seed = (i: number) => env.DB.prepare("INSERT INTO settlement_requests VALUES (?, ?, ?, 'pA', ?, ?, 'INR', 1, 'OPEN', 1, 1)").bind(g, `seed-${i}`, `px-${i}`, alice.uid, alice.uid);
    await env.DB.batch(Array.from({ length: MAX_OPEN_REQUESTS_PER_GROUP - 1 }, (_, i) => seed(i)));
    const racing = raceBeforeWrite(on, () => seed(MAX_OPEN_REQUESTS_PER_GROUP).run());
    expect(await errorCode(createSettlementRequest(racing, alice.uid, body(g), 10))).toBe('LIMIT_REACHED');
    expect(await row("SELECT COUNT(*) c FROM settlement_requests WHERE group_id = ? AND status = 'OPEN'", g)).toMatchObject({ c: MAX_OPEN_REQUESTS_PER_GROUP });
  });

  it('race: a newer request supersedes this one while it is being dismissed, so the answer says SUPERSEDED', async () => {
    const { alice, bob, g } = await trip();
    const r = await createSettlementRequest(on, alice.uid, body(g), 10);
    const racing = raceBeforeWrite(on, () => createSettlementRequest(on, alice.uid, body(g, { amountMinor: 5000 }), 11));
    expect((await dismissSettlementRequest(racing, bob.uid, { operationId: op(), groupId: g, requestId: r.doc.requestId }, 12)).doc.status).toBe('SUPERSEDED');
    expect((await row('SELECT status s FROM settlement_requests WHERE request_id = ?', r.doc.requestId)).s).toBe('SUPERSEDED');
  });

  it('are hidden from a member whose access was revoked', async () => {
    const { alice, bob, g } = await trip();
    await createSettlementRequest(on, alice.uid, body(g), 10);
    await env.DB.prepare('UPDATE access SET revoked_at = 1 WHERE group_id = ? AND uid = ?').bind(g, bob.uid).run();
    expect((await listSettlementRequests(on, bob.uid, {})).incoming).toEqual([]);
  });

  it('a recorded repayment of at least the asked amount closes the request; a smaller one does not', async () => {
    const { alice, bob, g } = await trip();
    const pay = (id: string, amountMinor: number) => createExpense(on, alice.uid, { operationId: op(), groupId: g,
      expense: { expenseId: id, ...repaymentFields({ from: 'pB', to: 'pA', amountMinor, currencyCode: 'INR', date: '2026-11-02', note: 'Repayment', now: 5 }) } }, 30);
    const r = await createSettlementRequest(on, alice.uid, body(g), 10);
    const status = async () => (await row('SELECT status s FROM settlement_requests WHERE request_id = ?', r.doc.requestId)).s;
    await pay('rp1', 1000);
    expect(await status()).toBe('OPEN');
    await pay('rp2', 4250);
    expect(await status()).toBe('SUPERSEDED');
    expect((await listSettlementRequests(on, bob.uid, {})).incoming).toEqual([]);
  });
});

// G7 (docs/DATA_INVENTORY.md): leaving or being removed dismisses the open requests the member sent or was asked to pay, in
// the same batch, so they stop counting toward the group's cap and don't come back if the member is invited again.
describe('settlement requests when a member leaves or is removed', () => {
  it('leaving dismisses the requests they sent and the ones addressed to them; others stay open', async () => {
    const { alice, bob, g } = await trip();
    const dee = await join(alice, g, 'editor', 'pC');
    const toBob = await createSettlementRequest(on, alice.uid, body(g), 10);
    const fromBob = await createSettlementRequest(on, bob.uid, body(g, { fromParticipantId: 'pA', toParticipantId: 'pB' }), 11);
    const toDee = await createSettlementRequest(on, alice.uid, body(g, { fromParticipantId: 'pC' }), 12);
    const status = async (id: string) => (await row('SELECT status s FROM settlement_requests WHERE group_id = ? AND request_id = ?', g, id)).s;
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).status).toBe(200);
    expect(await status(toBob.doc.requestId)).toBe('DISMISSED');
    expect(await status(fromBob.doc.requestId)).toBe('DISMISSED');
    expect(await status(toDee.doc.requestId)).toBe('OPEN');
    expect((await listSettlementRequests(on, alice.uid, {})).sent.map((r) => r.requestId)).toEqual([toDee.doc.requestId]);
    // Removal by the owner does the same.
    expect((await call(alice, 'v2RemoveMember', { operationId: op(), groupId: g, targetUid: dee.uid })).status).toBe(200);
    expect(await status(toDee.doc.requestId)).toBe('DISMISSED');
    expect((await listSettlementRequests(on, alice.uid, {})).sent).toEqual([]);
  });
});
