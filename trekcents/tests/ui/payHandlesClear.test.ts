import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearPayHandles, readPayHandles, writePayHandles } from '../../src/features/settings/payHandles';

jest.mock('@react-native-async-storage/async-storage', () => {
  const m = new Map<string, string>();
  return { __esModule: true, default: { getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: string) => void m.set(k, v), removeItem: async (k: string) => void m.delete(k) } };
});

// Deleting the account erases this phone (switchDeps cleanup); payment handles must not survive for the next account.
test('clearPayHandles removes the saved handles', async () => {
  await writePayHandles({ venmo: 'asha-k' } as never);
  expect(Object.keys(await readPayHandles())).not.toHaveLength(0);
  await clearPayHandles();
  expect(await readPayHandles()).toEqual({});
  expect(await AsyncStorage.getItem('monisplit.payHandles.v1')).toBeNull();
});
