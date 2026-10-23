// Identity isolation 2.6: with REQUIRE_SIGN_IN on, an account with no sign-in method (a device-only, legacy account)
// can't create or join a cloud group, but keeps working in the groups it already has, with no deadline. Adding email
// sign-in lifts the block. The switch ships off, so these tests pass it explicitly.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createGroup } from '../src/groups';
import { redeemInvite, redeemLegacyCode } from '../src/invites';
import { createExpense } from '../src/expenses';
import { outbox } from '../src/webauth/email';
import { startEmailEnroll, verifyEmailEnroll } from '../src/webauth/enroll';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
const on = { ...env, REQUIRE_SIGN_IN: 'on' };
const op = () => `op-${++n}`;
const group = (groupId: string) => ({
  operationId: op(), groupId, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
  participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA',
});
const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));
const inviteToken = async (u: User, groupId: string) => {
  const r = await SELF.fetch('https://api.test/v1/call/v2CreateInvite', {
    method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify({ groupId }),
  });
  return ((await r.json()) as any).data.token as string;
};
const addEmail = async (u: User) => {
  const email = `signin-required-${++n}@example.com`;
  await startEmailEnroll(env, u.uid, { email }, Date.now(), u.ip);
  const code = outbox.filter((m) => m.to === email).at(-1)!.code;
  await verifyEmailEnroll(env, u.uid, { email, code }, Date.now(), u.ip);
};

describe('verified sign-in for new cloud use (2.6)', () => {
  it('is off unless REQUIRE_SIGN_IN is on', async () => {
    const alice = await user();
    expect(await errorCode(createGroup(env, alice.uid, group(`sr-${++n}`), Date.now()))).toBe('OK');
    expect(await errorCode(createGroup({ ...env, REQUIRE_SIGN_IN: 'off' }, alice.uid, group(`sr-${++n}`), Date.now()))).toBe('OK');
  });

  it('refuses create and join for a device-only account, which still writes to its existing group', async () => {
    const alice = await user(); const mine = `sr-${++n}`;
    await createGroup(env, alice.uid, group(mine), Date.now()); // made before the switch
    expect(await errorCode(createGroup(on, alice.uid, group(`sr-${++n}`), Date.now()))).toBe('SIGN_IN_REQUIRED');

    const bob = await user(); const theirs = `sr-${++n}`;
    await createGroup(env, bob.uid, group(theirs), Date.now());
    const token = await inviteToken(bob, theirs);
    expect(await errorCode(redeemInvite(on, alice.uid, { token }, Date.now(), alice.ip))).toBe('SIGN_IN_REQUIRED');
    // The refused join used nothing up: the same invite still works once the switch is off.
    const uses = await env.DB.prepare('SELECT uses FROM invites WHERE group_id = ?').bind(theirs).first<{ uses: number }>();
    expect(uses?.uses).toBe(0);

    const code = `SR${String(++n).padStart(6, '0').slice(-6)}`;
    await env.DB.prepare('INSERT INTO legacy_map (code, group_id, revoked_at) VALUES (?, ?, NULL)').bind(code, theirs).run();
    expect(await errorCode(redeemLegacyCode(on, alice.uid, { code, confirmed: true },Date.now(), alice.ip))).toBe('SIGN_IN_REQUIRED');

    // Existing membership keeps working: writing an expense, and re-redeeming an invite to a group already joined.
    const expense = { expenseId: crypto.randomUUID(), description: 'Tea', expenseDate: '2026-11-02', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE',
      originalCurrencyCode: 'INR', originalAmountMinor: 1000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 1000, categoryId: 'food', categorySource: 'USER' };
    expect(await errorCode(createExpense(on, alice.uid, { operationId: op(), groupId: mine, expense }, Date.now()))).toBe('OK');
    const own = await inviteToken(alice, mine);
    const again = await redeemInvite(on, alice.uid, { token: own }, Date.now(), alice.ip);
    expect(again).toMatchObject({ groupId: mine, alreadyMember: true });
  });

  it('lets the account create and join once it adds email sign-in', async () => {
    const alice = await user();
    expect(await errorCode(createGroup(on, alice.uid, group(`sr-${++n}`), Date.now()))).toBe('SIGN_IN_REQUIRED');
    await addEmail(alice);
    expect(await errorCode(createGroup(on, alice.uid, group(`sr-${++n}`), Date.now()))).toBe('OK');

    const bob = await user(); const theirs = `sr-${++n}`;
    await createGroup(env, bob.uid, group(theirs), Date.now());
    const token = await inviteToken(bob, theirs);
    expect(await redeemInvite(on, alice.uid, { token }, Date.now(), alice.ip)).toMatchObject({ groupId: theirs, alreadyMember: false });
  });
});

describe('legacy code gives no oracle before sign-in', () => {
  it('a caller without a sign-in method gets SIGN_IN_REQUIRED for a valid, revoked, unknown and orphaned code alike', async () => {
    const alice = await user(); const bob = await user(); const theirs = `sr-${++n}`;
    await createGroup(env, bob.uid, group(theirs), Date.now());
    const mk = async (g: string, revoked: number | null) => {
      const code = `SR${String(++n).padStart(6, '0').slice(-6)}`;
      await env.DB.prepare('INSERT INTO legacy_map (code, group_id, revoked_at) VALUES (?, ?, ?)').bind(code, g, revoked).run();
      return code;
    };
    const codes = [await mk(theirs, null), await mk(theirs, Date.now()), await mk(`gone-${++n}`, null), 'ZZ999999'];
    for (const code of codes) {
      expect(await errorCode(redeemLegacyCode(on, alice.uid, { code, confirmed: true }, Date.now(), alice.ip))).toBe('SIGN_IN_REQUIRED');
    }
    // With the switch off the invalid code is invalid again, so the order change only matters when sign-in is required.
    expect(await errorCode(redeemLegacyCode(env, alice.uid, { code: 'ZZ999999', confirmed: true }, Date.now(), alice.ip))).toBe('INVITE_INVALID');
  });
});
