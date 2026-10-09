// A reserved local namespace. Never adopted as an authenticated account.
import type { Repo } from './repo';
import type { GroupStore } from './groups';
import type { ExpenseDoc, GroupDoc, ParticipantDoc } from '../domain/schema';
export const SAMPLE_UID = 'local:sample';
export const SAMPLE_GROUP = 'local:sample-trip';
export const isSample = (id: string) => id === SAMPLE_GROUP;
export async function ensureSampleTrip(repo: Repo, groups: GroupStore) {
  const stamp = { revision: 1, updatedAt: 1735689600000, updatedByUid: SAMPLE_UID };
  const group: GroupDoc = { ...stamp, schemaVersion: 2, name: 'Sample trip', groupCurrencyCode: 'INR', currencyExponent: 2,
    accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2025-01-01', createdAt: stamp.updatedAt, createdByUid: SAMPLE_UID };
  await repo.upsertServerGroup(SAMPLE_GROUP, group);
  for (const [id, name, date] of [['a', 'Asha', '2025-01-01'], ['b', 'Bala', '2025-01-01'], ['c', 'Charan', '2025-01-01'], ['d', 'Divya', '2025-01-04']]) {
    const p: ParticipantDoc = { ...stamp, participantId: `sample-${id}`, displayName: name, effectiveFromDate: date,
      joiningPolicy: 'PROSPECTIVE', isActive: true, addedAt: stamp.updatedAt, addedByUid: SAMPLE_UID };
    await repo.upsertServerParticipant(SAMPLE_GROUP, p);
  }
  for (const [id, description, amount, date, payer, category] of [
    ['hotel', 'Hotel', 300000, '2025-01-01', 'a', 'stay'], ['food', 'Lunch', 150000, '2025-01-03', 'b', 'food'],
    ['cab', 'Cab', 200000, '2025-01-04', 'c', 'travel'], ['dinner', 'Dinner', 200000, '2025-01-05', 'd', 'food'],
  ] as const) {
    const e: ExpenseDoc = { ...stamp, groupId: SAMPLE_GROUP, schemaVersion: 2, expenseId: `sample-${id}`, description,
      expenseDate: date, payerParticipantId: `sample-${payer}`, splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR',
      originalCurrencyExponent: 2, originalAmountMinor: amount, convertedGroupAmountMinor: amount, rateToGroupCurrency: '1',
      rateSource: 'SAME_CURRENCY', rateEnteredAt: stamp.updatedAt, categoryId: category, categorySource: 'USER',
      createdAt: stamp.updatedAt, createdByUid: SAMPLE_UID, clientOperationId: `sample-${id}` };
    await repo.upsertServerExpense(e);
  }
  await groups.upsertMembership(SAMPLE_UID, SAMPLE_GROUP, 'viewer', false);
}
