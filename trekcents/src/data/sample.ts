// A reserved local namespace. Never adopted as an authenticated account.
import type { Repo } from './repo';
import type { GroupStore } from './groups';
import type { ExpenseDoc, GroupDoc, ParticipantDoc } from '../domain/schema';
export const SAMPLE_UID = 'local:sample';
// Identity for groups created on this phone while no cloud account exists.
export const LOCAL_UID = 'local:device';
export const SAMPLE_GROUP = 'local:sample-trip';
// Test groups earlier builds seeded alongside the sample. No longer created,
// but copies already on a phone are still owned by the sample account and
// must stay openable and removable.
const LEGACY_TEST_GROUPS = ['local:test-family', 'local:test-weekend', 'local:test-flatmates'];
export const isSample = (id: string) => id === SAMPLE_GROUP || LEGACY_TEST_GROUPS.includes(id);
// A group the server keeps, so a payment's receiver can confirm it there. Phone-only groups and samples never sync
// (data/sync.ts), so nothing in them can wait for a confirmation (domain/pendingPayments.ts).
export const confirmsOnServer = (groupId: string, group: Pick<GroupDoc, 'createdByUid'>) =>
  !isSample(groupId) && group.createdByUid !== LOCAL_UID && group.createdByUid !== SAMPLE_UID;

async function ensureLocalGroup(repo: Repo, groups: GroupStore, groupId: string, name: string, currency: string, start: string, people: readonly string[], expenses: readonly (readonly [string, number, string, number, string])[], joinDates: Readonly<Record<string, string>> = {}) {
  const stamp = { revision: 1, updatedAt: 1735689600000, updatedByUid: SAMPLE_UID };
  const group: GroupDoc = { ...stamp, schemaVersion: 2, name, groupCurrencyCode: currency, currencyExponent: 2,
    accountingTimeZone: currency === 'INR' ? 'Asia/Kolkata' : 'America/Chicago', accountingStartDate: start, createdAt: stamp.updatedAt, createdByUid: SAMPLE_UID };
  await repo.upsertServerGroup(groupId, group);
  const participantIds: string[] = [];
  for (const [i, displayName] of people.entries()) {
    const id = groupId === SAMPLE_GROUP ? `sample-${String.fromCharCode(97 + i)}` : `${groupId.slice(6)}-${i + 1}`;
    participantIds.push(id);
    const p: ParticipantDoc = { ...stamp, participantId: id, displayName, effectiveFromDate: joinDates[displayName] ?? start,
      joiningPolicy: 'PROSPECTIVE', isActive: true, addedAt: stamp.updatedAt, addedByUid: SAMPLE_UID };
    await repo.upsertServerParticipant(groupId, p);
  }
  for (const [i, [description, amount, date, payer, category]] of expenses.entries()) {
    const id = groupId === SAMPLE_GROUP ? ['sample-hotel', 'sample-food', 'sample-cab', 'sample-dinner'][i] : `test-${groupId.slice(6)}-${i + 1}`;
    const e: ExpenseDoc = { ...stamp, groupId, schemaVersion: 2, expenseId: id, description,
      expenseDate: date, payerParticipantId: participantIds[payer], splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: currency,
      originalCurrencyExponent: 2, originalAmountMinor: amount, convertedGroupAmountMinor: amount, rateToGroupCurrency: '1',
      rateSource: 'SAME_CURRENCY', rateEnteredAt: stamp.updatedAt, categoryId: category, categorySource: 'USER',
      createdAt: stamp.updatedAt, createdByUid: SAMPLE_UID, clientOperationId: id };
    await repo.upsertServerExpense(e);
  }
  // An explicit tap: brings back a sample removed from this phone earlier,
  // which upsertMembership would leave hidden (and the group screen empty).
  await groups.joinedOnThisPhone(SAMPLE_UID, groupId, 'viewer');
}

export async function ensureSampleTrip(repo: Repo, groups: GroupStore) {
  const sampleExpenses: readonly (readonly [string, number, string, number, string])[] = [
    ['Hotel', 300000, '2025-01-01', 0, 'stay'], ['Lunch', 150000, '2025-01-03', 1, 'food'],
    ['Cab', 200000, '2025-01-04', 2, 'travel'], ['Dinner', 200000, '2025-01-05', 3, 'food'],
  ];
  await ensureLocalGroup(repo, groups, SAMPLE_GROUP, 'Sample group', 'INR', '2025-01-01', ['Asha', 'Bala', 'Charan', 'Divya'], sampleExpenses, { Divya: '2025-01-04' });
}
