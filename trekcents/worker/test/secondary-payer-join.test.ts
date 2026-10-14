// Moving a participant's join date later must not strand an expense they contributed to as a secondary payer.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createGroup, updateParticipant } from '../src/groups';
import { createExpense } from '../src/expenses';
import { setApprovalRequired } from '../src/membership';
import { checkExpenseInGroup } from '../../src/domain/expenseCommands';
import { participantDoc } from '../src/docs';

const on = { ...env, FEATURES_ON: 'advancedSplits' };
let n = 0;
const op = () => `sp-${++n}-${crypto.randomUUID()}`;
async function trip() {
  const uid = crypto.randomUUID(), groupId = crypto.randomUUID();
  await createGroup(env, uid, { operationId: op(), groupId, name: 'Review', groupCurrencyCode: 'INR', accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'a', displayName: 'A' }, { participantId: 'b', displayName: 'B' }], creatorParticipantId: 'a' }, Date.now());
  return { uid, groupId };
}
const expense = (more = {}) => ({ expenseId: 'e', description: 'Dinner', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE',
  originalCurrencyCode: 'INR', originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1,
  convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO',
  payerContributions: [{ participantId: 'a', amountMinor: 8000 }, { participantId: 'b', amountMinor: 4000 }], ...more });
const move = (uid: string, groupId: string, date: string) =>
  updateParticipant(on, uid, { groupId, operationId: op(), participantId: 'b', expectedRevision: 1, joiningPolicy: 'PROSPECTIVE', effectiveFromDate: date }, Date.now());

describe.each([false, true])('approval required = %s', (approval) => {
  it('refuses a later join date than a secondary payer contribution, leaving the saved expense valid', async () => {
    const { uid, groupId } = await trip();
    if (approval) await setApprovalRequired(env, uid, { groupId, enabled: true }, Date.now());
    await createExpense(on, uid, { groupId, operationId: op(), expense: expense() }, Date.now());
    await expect(move(uid, groupId, '2026-03-01')).rejects.toMatchObject({ code: 'PAYER_BEFORE_JOIN', extra: { date: '2026-02-01' } });
    const people = (await env.DB.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<any>()).results.map(participantDoc);
    expect(people.find((p) => p.participantId === 'b')!.effectiveFromDate).toBe('2026-01-01');
    expect(checkExpenseInGroup(expense() as any, { groupCurrencyCode: 'INR', accountingStartDate: '2026-01-01' }, people)).toBeNull();
  });

  it('still allows a join date on or before the secondary payer\'s earliest expense', async () => {
    const { uid, groupId } = await trip();
    if (approval) await setApprovalRequired(env, uid, { groupId, enabled: true }, Date.now());
    await createExpense(on, uid, { groupId, operationId: op(), expense: expense() }, Date.now());
    expect((await move(uid, groupId, '2026-02-01')).doc.effectiveFromDate).toBe('2026-02-01');
  });
});
