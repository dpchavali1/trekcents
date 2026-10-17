import AsyncStorage from '@react-native-async-storage/async-storage';

export type CoachId = 'firstGroup' | 'firstExpense' | 'afterManual';

const key = (id: CoachId) => `monisplit.coach.seen.v1.${id}`;

/** Whether this coach line has not been dismissed yet. Storage trouble means "do not show": a hint is never worth nagging. */
export async function readCoachDue(id: CoachId): Promise<boolean> {
  try { return (await AsyncStorage.getItem(key(id))) === null; } catch { return false; }
}

export async function markCoachSeen(id: CoachId): Promise<void> {
  try { await AsyncStorage.setItem(key(id), '1'); } catch { /* shown again next time at worst */ }
}
