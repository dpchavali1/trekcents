// Turning approval on must invalidate any write already authorized under the old policy: the toggle takes the same
// group change token as ledger and membership writes, so a racing write re-runs and sees the new policy.
import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { createGroup, addParticipant } from '../src/groups';
import { createExpense, deleteExpense, updateExpense } from '../src/expenses';
import { setApprovalRequired } from '../src/membership';
import { getChanges } from '../src/feed';
import { raceBeforeWrite } from './race';

let n = 0;
const op = () => `race-${++n}-${crypto.randomUUID()}`;
async function trip() {
  const uid = crypto.randomUUID(), groupId = crypto.randomUUID();
  await createGroup(env, uid, { operationId: op(), groupId, name: 'Review', groupCurrencyCode: 'INR', accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'a', displayName: 'A' }, { participantId: 'b', displayName: 'B' }], creatorParticipantId: 'a' }, Date.now());
  const bob = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO access (group_id, uid, role, linked_participant_id, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', 'b', ?, 1, ?, ?)")
    .bind(groupId, bob, Date.now(), Date.now(), uid).run();
  await env.DB.prepare('UPDATE participants SET claimed_by_uid = ? WHERE group_id = ? AND participant_id = ?').bind(bob, groupId, 'b').run();
  const now = Date.now();
  await createExpense(env, uid, { groupId, operationId: op(), expense: expense() }, now - 3600_000);
  return { uid, bob, groupId, now };
}
const expense = (more = {}) => ({ expenseId: 'e', description: 'Dinner', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE',
  originalCurrencyCode: 'INR', originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1,
  convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO', ...more });
const approvalOn = async (groupId: string) => await env.DB.prepare('SELECT approval_required FROM groups WHERE group_id = ?').bind(groupId).first('approval_required');
const requests = async (groupId: string) => await env.DB.prepare('SELECT COUNT(*) AS n FROM change_requests WHERE group_id = ?').bind(groupId).first('n');

it('an edit authorized under the old policy is re-checked when approval turns on', async () => {
  const { uid, bob, groupId, now } = await trip();
  const racing = raceBeforeWrite(env, () => setApprovalRequired(env, uid, { groupId, enabled: true }, now));
  await expect(updateExpense(racing, bob, { groupId, operationId: op(), expectedRevision: 1,
    expense: expense({ originalAmountMinor: 24000, convertedGroupAmountMinor: 24000 }) }, now)).rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' });
  expect(await approvalOn(groupId)).toBe(1);
  const row = await env.DB.prepare('SELECT revision, doc_json FROM expenses WHERE group_id = ? AND expense_id = ?').bind(groupId, 'e').first<any>();
  expect(row.revision).toBe(1);
  expect(JSON.parse(row.doc_json).convertedGroupAmountMinor).toBe(12000);
  expect(await requests(groupId)).toBe(0);
});

it('a delete authorized under the old policy is re-checked when approval turns on', async () => {
  const { uid, bob, groupId, now } = await trip();
  const racing = raceBeforeWrite(env, () => setApprovalRequired(env, uid, { groupId, enabled: true }, now));
  await expect(deleteExpense(racing, bob, { groupId, operationId: op(), expenseId: 'e', expectedRevision: 1 }, now))
    .rejects.toMatchObject({ code: 'APPROVAL_REQUIRED' });
  expect(await env.DB.prepare('SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = ?').bind(groupId, 'e').first('deleted_at')).toBeNull();
});

it('a retroactive participant change authorized under the old policy is re-checked when approval turns on', async () => {
  const { uid, bob, groupId, now } = await trip();
  const racing = raceBeforeWrite(env, () => setApprovalRequired(env, uid, { groupId, enabled: true }, now));
  await expect(addParticipant(racing, bob, { groupId, operationId: op(), participantId: 'c', displayName: 'C', joiningPolicy: 'RETROACTIVE', effectiveFromDate: '2026-01-01' }, now))
    .rejects.toMatchObject({ code: 'UNLINKED_CONSENT_REQUIRED' }); // the new person would have to agree, and has no account yet
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM participants WHERE group_id = ? AND participant_id = ?').bind(groupId, 'c').first('n')).toBe(0);
});

it('the toggle publishes the group to readers and an idempotent repeat adds nothing', async () => {
  const { uid, groupId, now } = await trip();
  const before = (await getChanges(env.DB, uid, groupId, '0', null)).nextSeq;
  await setApprovalRequired(env, uid, { groupId, enabled: true }, now);
  const feed = await getChanges(env.DB, uid, groupId, String(before), null);
  expect(feed.items.map((i) => i.entityType)).toEqual(['group']);
  await setApprovalRequired(env, uid, { groupId, enabled: true }, now);
  expect((await getChanges(env.DB, uid, groupId, String(feed.nextSeq), null)).items).toEqual([]);
});
