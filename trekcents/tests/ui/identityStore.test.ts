import AsyncStorage from '@react-native-async-storage/async-storage';
import { secureIdentityStore } from '../../src/data/cloud';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockSecure.set(k, v),
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));

const KEY = 'trekcents.v2.identity';
beforeEach(async () => { mockSecure.clear(); await AsyncStorage.clear(); });

test('a new identity is written to secure storage, never AsyncStorage', async () => {
  await secureIdentityStore.set('{"uid":"a"}');
  expect(mockSecure.get(KEY)).toBe('{"uid":"a"}');
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
});

test('an identity left in AsyncStorage by an older install moves to secure storage', async () => {
  await AsyncStorage.setItem(KEY, '{"uid":"old"}');
  expect(await secureIdentityStore.get()).toBe('{"uid":"old"}');
  expect(mockSecure.get(KEY)).toBe('{"uid":"old"}');
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
});

test('clear removes the identity from both stores', async () => {
  await AsyncStorage.setItem(KEY, 'x');
  mockSecure.set(KEY, 'y');
  await secureIdentityStore.clear();
  expect(await secureIdentityStore.get()).toBeNull();
});
