// Step E4b: the Worker stores payerContributions only while FEATURES_ON names advancedSplits.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createExpense, updateExpense } from '../src/expenses';
import { requestExpenseChange } from '../src/membership';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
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
async function trip() {
  const alice = await user(); const g = `mpy-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
  return { alice, g };
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Hotel', expenseDate: '2026-11-02', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE',
  payerContributions: [{ participantId: 'pA', amountMinor: 8000 }, { participantId: 'pB', amountMinor: 4000 }], originalCurrencyCode: 'INR',
  originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000,
  convertedGroupAmountMinor: 12000, categoryId: 'stay', categorySource: 'AUTO', ...more,
});
const on = { ...env, FEATURES_ON: 'advancedSplits' };
const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));

describe('several payers', () => {
  it('is refused by the default Worker, on create and on a change request', async () => {
    const { alice, g } = await trip();
    const r = await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') });
    expect(r.status).toBe(400); expect(r.code).toBe('INVALID_ARGUMENT');
    expect((await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e2', { payerContributions: undefined }) })).status).toBe(200);
    expect(await errorCode(requestExpenseChange(env, alice.uid, { operationId: op(), groupId: g, kind: 'update', expenseId: 'e2', expectedRevision: 1, expense: exp('e2') }, Date.now())))
      .toBe('INVALID_ARGUMENT');
  });

  it('is stored and checked once advancedSplits is on, and switching it off stops new writes', async () => {
    const { alice, g } = await trip();
    const made = await createExpense(on, alice.uid, { operationId: op(), groupId: g, expense: exp('e1') }, Date.now());
    expect(made.doc.payerContributions).toEqual([{ participantId: 'pA', amountMinor: 8000 }, { participantId: 'pB', amountMinor: 4000 }]);
    expect(await errorCode(createExpense(on, alice.uid, { operationId: op(), groupId: g,
      expense: exp('e3', { payerContributions: [{ participantId: 'pA', amountMinor: 8000 }, { participantId: 'pB', amountMinor: 3999 }] }) }, Date.now()))).toBe('INVALID_ARGUMENT');
    // Back to one payer: the field is simply left out.
    const one = await updateExpense(on, alice.uid, { operationId: op(), groupId: g, expectedRevision: 1, expense: exp('e1', { payerContributions: undefined }) }, Date.now());
    expect(one.doc.payerContributions).toBeUndefined();
    expect(await errorCode(updateExpense({ ...on, FEATURES_OFF: 'advancedSplits' }, alice.uid, { operationId: op(), groupId: g, expectedRevision: 2, expense: exp('e1') }, Date.now())))
      .toBe('INVALID_ARGUMENT');
  });
});
