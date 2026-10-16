// Accountability: full audit snapshots, history reads, restoring a delete, "This is me" links, and the
// push to an expense's author/payer when someone else changes it. FCM and Google OAuth are stubbed.
import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { diffExpense } from '../../src/domain/history';
import { deleteExpense, restoreExpense, updateExpense } from '../src/expenses';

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
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}
const op = () => `op-${++n}`;
const tok = (s: string) => `${s}-`.padEnd(40, 'x');
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-11-02', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR',
  originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000,
  convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO', ...more,
});

// Alice creates the trip as A; Bob joins as an editor (not yet linked to anyone).
async function trip(viewer?: boolean) {
  const alice = await user(); const bob = await user(); const g = `hist-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
  const inv = (await call(alice, 'v2CreateInvite', { groupId: g, ...(viewer && { role: 'viewer' }) })).data as { token: string };
  await call(bob, 'v2RedeemInvite', { token: inv.token });
  return { alice, bob, g };
}
const history = (u: User, g: string, more: object = {}) => call(u, 'v2GetHistory', { groupId: g, ...more });

afterEach(() => vi.restoreAllMocks());

describe('expense history', () => {
  it('keeps full before/after snapshots and lists them newest first, per expense or per group', async () => {
    const { alice, bob, g } = await trip();
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') });
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e2') });
    await call(bob, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: 1, expense: exp('e1', { description: 'Dinner', payerParticipantId: 'pB', originalAmountMinor: 15000, convertedGroupAmountMinor: 15000 }) });

    const one = (await history(bob, g, { expenseId: 'e1' })).data;
    expect(one.entries.map((e: any) => e.type)).toEqual(['EXPENSE_UPDATED', 'EXPENSE_CREATED']);
    const [upd] = one.entries;
    expect(upd).toMatchObject({ actorUid: bob.uid, expenseId: 'e1' });
    expect(upd.before).toMatchObject({ description: 'Lunch', payerParticipantId: 'pA', revision: 1 });
    expect(upd.after).toMatchObject({ description: 'Dinner', payerParticipantId: 'pB', revision: 2 });
    expect(upd.after.clientOperationId).toBeUndefined();
    expect(diffExpense(upd.before, upd.after).map((c) => c.field)).toEqual(['description', 'amount', 'payer']);

    const all = (await history(alice, g)).data;
    expect(all.entries.map((e: any) => e.expenseId)).toEqual(['e1', 'e2', 'e1']);
    const page = (await history(alice, g, { limit: 2 })).data;
    expect(page.hasMore).toBe(true);
    const rest = (await history(alice, g, { limit: 2, beforeId: page.entries[1].id })).data;
    expect(rest).toMatchObject({ hasMore: false, entries: [{ type: 'EXPENSE_CREATED', expenseId: 'e1' }] });
  });

  it('is readable by viewers but not by outsiders, and rejects bad requests', async () => {
    const { bob, g } = await trip(true);
    expect((await history(bob, g)).status).toBe(200);
    expect((await history(await user(), g)).code).toBe('ACCESS_DENIED');
    expect((await history(bob, g, { limit: 500 })).status).toBe(400);
    expect((await call(bob, 'v2GetHistory', { groupId: g, extra: 1 })).status).toBe(400);
  });

  it('restores a deleted expense once, audits it, and refuses a stale revision', async () => {
    const { alice, bob, g } = await trip();
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') });
    await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 1 });
    expect((await call(alice, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 1 })).code).toBe('CONFLICT');
    const res = await call(alice, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 2 });
    expect(res.data).toMatchObject({ revision: 3, doc: { deletedAt: null, description: 'Lunch', updatedByUid: alice.uid } });
    expect(await rows('SELECT deleted_at, revision FROM expenses WHERE group_id = ? AND expense_id = ?', g, 'e1')).toEqual([{ deleted_at: null, revision: 3 }]);
    // Already restored: answers with the current version instead of failing.
    expect((await call(bob, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 2 })).data).toMatchObject({ revision: 3 });
    const types = (await history(alice, g, { expenseId: 'e1' })).data.entries.map((e: any) => e.type);
    expect(types).toEqual(['EXPENSE_RESTORED', 'EXPENSE_DELETED', 'EXPENSE_CREATED']);
    const viewer = (await trip(true));
    expect((await call(viewer.bob, 'v2RestoreExpense', { operationId: op(), groupId: viewer.g, expenseId: 'e1', expectedRevision: 2 })).code).toBe('ROLE_FORBIDDEN');
  });
});

describe('linkSelf', () => {
  it('links the caller to one person, moves the claim on relink, and audits it', async () => {
    const { alice, bob, g } = await trip();
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).data.doc).toMatchObject({ pendingParticipantId: 'pB' });
    const r = await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: true });
    expect(r.data.doc).toMatchObject({ linkedParticipantId: 'pB' });
    expect(await rows('SELECT participant_id, claimed_by_uid FROM participants WHERE group_id = ? ORDER BY participant_id', g))
      .toEqual([{ participant_id: 'pA', claimed_by_uid: alice.uid }, { participant_id: 'pB', claimed_by_uid: bob.uid }]);
    // The participant change reaches every phone through the feed.
    const feed = await SELF.fetch(`https://api.test/v1/groups/${g}/changes?since=0`, { headers: { Authorization: `Bearer ${alice.token}` } });
    const items = ((await feed.json()) as any).data.items;
    expect(items.find((i: any) => i.doc?.participantId === 'pB').doc.claimedByUid).toBe(bob.uid);

    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pA' })).code).toBe('PARTICIPANT_CLAIMED');
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null });
    expect(await rows('SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = ?', g, 'pB')).toEqual([{ claimed_by_uid: null }]);
    expect(await rows("SELECT type, before_json, after_json FROM audit WHERE group_id = ? AND type IN ('ACCESS_LINKED', 'CLAIM_APPROVED') ORDER BY id", g)).toEqual([
      { type: 'CLAIM_APPROVED', before_json: '{"participantId":null}', after_json: '{"participantId":"pB"}' },
      { type: 'ACCESS_LINKED', before_json: '{"participantId":"pB"}', after_json: '{"participantId":null}' },
    ]);
  });

  // Identity isolation item 1: removing access never frees an accounting identity.
  it('refuses a person whose account was removed, and rejects unknown people', async () => {
    const { alice, bob, g } = await trip();
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' }); // accepts the owner's proposal
    await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    const carol = await user();
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data as { token: string };
    await call(carol, 'v2RedeemInvite', { token: inv.token });
    expect((await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(412);
    expect((await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'nobody' })).status).toBe(404);
  });
});

describe('expense push', () => {
  it("tells the author and the linked payer when someone else edits, deletes or restores, never the actor", async () => {
    const { alice, bob, g } = await trip();
    const carol = await user();
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data as { token: string };
    await call(carol, 'v2RedeemInvite', { token: inv.token });
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' }); // accepts the owner's proposal
    const ta = tok(`a${++n}`), tb = tok(`b${++n}`), tc = tok(`c${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: ta });
    await call(bob, 'v2RegisterPushToken', { token: tb });
    await call(carol, 'v2RegisterPushToken', { token: tc });
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1', { payerParticipantId: 'pB' }) });

    const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', (k as CryptoKeyPair).privateKey));
    const e = { ...env, FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'demo', client_email: 's@demo.iam.gserviceaccount.com',
      private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n` }) };
    const sent: any[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      sent.push(JSON.parse(String(init?.body)).message);
      return Response.json({ name: 'ok' });
    });

    // Carol edits: Alice (author) and Bob (payer) hear about it.
    await updateExpense(e, carol.uid, { operationId: op(), groupId: g, expectedRevision: 1, expense: exp('e1', { payerParticipantId: 'pB', description: 'Taxi' }) }, Date.now());
    expect(sent.map((m) => m.token).sort()).toEqual([ta, tb].sort());
    expect(sent[0].notification.body).toBe('An expense you added or paid was changed.');
    expect(sent[0].data).toEqual({ kind: 'expense', ref: expect.any(String) });
    expect(JSON.stringify(sent)).not.toContain(g);
    // Bob deletes: only Alice; Alice restores: only Bob.
    sent.length = 0;
    await deleteExpense(e, bob.uid, { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 2 }, Date.now());
    expect(sent.map((m) => m.token)).toEqual([ta]);
    sent.length = 0;
    const deferred: Promise<unknown>[] = [];
    await restoreExpense(e, alice.uid, { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 3 }, Date.now(), '', '', (p) => deferred.push(p));
    await Promise.all(deferred);
    expect(sent.map((m) => m.token)).toEqual([tb]);
    expect(sent[0].notification.body).toBe('An expense you added or paid was restored.');
  });
});
