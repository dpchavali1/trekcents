// A reserved local namespace. Never adopted as an authenticated account.
import type { Repo } from './repo';
import type { GroupStore } from './groups';
import type { ExpenseDoc, GroupDoc, ParticipantDoc } from '../domain/schema';
export const SAMPLE_UID = 'local:sample';
// Identity for groups created on this phone while no cloud account exists.
export const LOCAL_UID = 'local:device';
export const SAMPLE_GROUP = 'local:sample-trip';
const LOCAL_TEST_GROUPS = [
  { id: 'local:test-family', name: 'Test · Family holiday', currency: 'INR', start: '2026-10-01', people: ['Asha', 'Bala', 'Charan', 'Divya', 'Esha'], expenses: [['Stay', 325000, '2026-10-01', 0, 'stay'], ['Groceries', 48750, '2026-10-02', 1, 'food'], ['Museum', 84000, '2026-10-03', 2, 'other']] },
  { id: 'local:test-weekend', name: 'Test · Weekend away', currency: 'USD', start: '2026-10-03', people: ['Alex', 'Jordan', 'Morgan', 'Riley'], expenses: [['Cabin', 42000, '2026-10-03', 0, 'stay'], ['Dinner', 12650, '2026-10-04', 1, 'food'], ['Car rental', 18900, '2026-10-04', 2, 'travel']] },
  { id: 'local:test-flatmates', name: 'Test · Flatmates', currency: 'EUR', start: '2026-10-01', people: ['Luca', 'Mia', 'Noah', 'Sofia'], expenses: [['Electricity', 9630, '2026-10-01', 0, 'other'], ['Market', 5475, '2026-10-02', 1, 'food'], ['Train tickets', 2420, '2026-10-03', 2, 'travel']] },
] as const;
export const isSample = (id: string) => id === SAMPLE_GROUP || LOCAL_TEST_GROUPS.some((g) => g.id === id);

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
  await groups.upsertMembership(SAMPLE_UID, groupId, 'viewer', false);
}

export async function ensureSampleTrip(repo: Repo, groups: GroupStore) {
  const sampleExpenses: readonly (readonly [string, number, string, number, string])[] = [
    ['Hotel', 300000, '2025-01-01', 0, 'stay'], ['Lunch', 150000, '2025-01-03', 1, 'food'],
    ['Cab', 200000, '2025-01-04', 2, 'travel'], ['Dinner', 200000, '2025-01-05', 3, 'food'],
  ];
  await ensureLocalGroup(repo, groups, SAMPLE_GROUP, 'Sample trip', 'INR', '2025-01-01', ['Asha', 'Bala', 'Charan', 'Divya'], sampleExpenses, { Divya: '2025-01-04' });
  for (const g of LOCAL_TEST_GROUPS) {
    await ensureLocalGroup(repo, groups, g.id, g.name, g.currency, g.start, g.people,
      g.expenses.map(([description, amount, date, payer, category]) => [description, amount, date, payer, category] as const));
  }
}
