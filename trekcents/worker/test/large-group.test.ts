// The approval and membership paths read a group's whole ledger (approvals.ts: participantBalance, participantUsed,
// participantImpact; membership.ts: loadCtx). Groups are capped by participants, not expenses, so this pins that a
// 2,000-expense group still gives exact answers (docs/MUTATION_AUDIT.md, "Unbounded ledger scans").
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { participantBalance, participantImpact, participantUsed } from '../src/approvals';
import { buildDoc, insertExpenseStmt } from '../src/expenses';
import { parseExpenseFields } from '../../src/domain/expenseCommands';

let n = Math.floor(Math.random() * 1e7);
async function call(u: { token: string; ip: string }, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}

describe('a group with 2,000 expenses', () => {
  it('gives exact balances, usage and impact, and the membership preview agrees', async () => {
    const ip = `10.9.${(++n >> 8) & 255}.${n & 255}`;
    const reg = ((await (await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' })).json()) as any).data;
    const alice = { uid: reg.uid as string, token: reg.accessToken as string, ip };
    const g = `big-${++n}`;
    expect((await call(alice, 'v2CreateGroup', { operationId: `op-${++n}`, groupId: g, name: 'Big', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }], creatorParticipantId: 'pA' })).status).toBe(200);

    const COUNT = 2000;
    const fields = parseExpenseFields({ expenseId: 'x', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
      originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO' });
    for (let from = 0; from < COUNT; from += 100) {
      await env.DB.batch(Array.from({ length: 100 }, (_, i) => {
        const id = `bulk-${from + i}`;
        const doc = buildDoc(g, { ...fields, expenseId: id }, { createdByUid: alice.uid, createdAt: 10 }, { operationId: id, revision: 1, at: 10, uid: alice.uid });
        return insertExpenseStmt(env.DB, doc, 10, alice.uid, id);
      }));
    }

    expect(await participantBalance(env.DB, g, 'pA')).toBe(COUNT * 15000); // paid 30000, own share 15000, 2,000 times
    expect(await participantBalance(env.DB, g, 'pB')).toBe(-COUNT * 15000);
    expect(await participantBalance(env.DB, g, 'pC')).toBe(0);
    expect(await participantUsed(env.DB, g, 'pB')).toBe(true);
    expect(await participantUsed(env.DB, g, 'pC')).toBe(false);
    const rows = (await env.DB.prepare('SELECT * FROM participants WHERE group_id = ?').bind(g).all<any>()).results;
    const impact = await participantImpact(env.DB, g, rows.map((r) => (r.participant_id === 'pC' ? { ...r, effective_from: '2026-03-01' } : r)), alice.uid, null);
    expect(impact.changed).toBe(0); // pC joins nobody's explicit split
    const preview = await call(alice, 'v2PreviewMembership', { groupId: g });
    expect(preview.data.balanceMinor).toBe(COUNT * 15000);
  }, 60_000);
});
