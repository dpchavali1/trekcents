// UX phase 3b: an unsaved Add expense kept on this phone per group (src/features/expenses/entryDraft.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
import { clearAllDrafts, clearDraft, loadDraft, saveDraft } from '../../src/features/expenses/entryDraft';
import { emptyEntry } from '../../src/features/expenses/entryForm';
import type { ItemStore } from '../../src/features/expenses/itemMemory';

function memoryStore(): ItemStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => { data.set(k, v); },
    remove: async (k) => { data.delete(k); },
  };
}

const state = { ...emptyEntry('2026-10-08', 'a'), amountText: '310', description: 'Ferry' };

test('a saved draft loads back for its own group only', async () => {
  const store = memoryStore();
  await saveDraft(store, 'g1', state, true, 1234);
  expect(await loadDraft(store, 'g1')).toEqual({ state, hadPhoto: true, savedAt: 1234 });
  expect(await loadDraft(store, 'g2')).toBeNull();
});

test('writes land in the order made, so a save then a clear leaves nothing', async () => {
  const store = memoryStore();
  const slowSet = store.set;
  store.set = async (k, v) => { await new Promise((r) => setTimeout(r, 5)); await slowSet(k, v); };
  void saveDraft(store, 'g1', state, false, 1);
  await clearDraft(store, 'g1');
  expect(store.data.size).toBe(0);
  // A load waits for writes still in flight.
  void saveDraft(store, 'g1', state, false, 2);
  expect((await loadDraft(store, 'g1'))?.savedAt).toBe(2);
});

test.each([
  ['not JSON', '{'],
  ['another version', JSON.stringify({ v: 2, state, hadPhoto: false, savedAt: 0 })],
  ['missing fields', JSON.stringify({ v: 1, state: { amountText: '1' }, hadPhoto: false, savedAt: 0 })],
])('a stored draft that is %s is dropped, not restored', async (_why, raw) => {
  const store = memoryStore();
  store.data.set('expense-draft:g1', raw);
  expect(await loadDraft(store, 'g1')).toBeNull();
  expect(store.data.has('expense-draft:g1')).toBe(false);
});

test('a storage failure is reported, never thrown at the form', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const broken: ItemStore = { get: () => Promise.reject(new Error('disk')), set: () => Promise.reject(new Error('disk')), remove: () => Promise.reject(new Error('disk')) };
  await expect(saveDraft(broken, 'g1', state, false, 0)).resolves.toBeUndefined();
  await expect(loadDraft(broken, 'g1')).resolves.toBeNull();
  expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toMatch(/expense_draft_failed/);
  warn.mockRestore();
});

test('wiping the account removes every group draft and nothing else', async () => {
  await AsyncStorage.setItem('expense-draft:g1', 'x');
  await AsyncStorage.setItem('expense-draft:g2', 'x');
  await AsyncStorage.setItem('other-key', 'kept');
  await clearAllDrafts();
  expect(await AsyncStorage.getItem('expense-draft:g1')).toBeNull();
  expect(await AsyncStorage.getItem('expense-draft:g2')).toBeNull();
  expect(await AsyncStorage.getItem('other-key')).toBe('kept');
});
