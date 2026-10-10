import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, secureIdentityStore } from '../../src/data/cloud';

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

test('reset cannot be undone by a registration response arriving late', async () => {
  let saved: string | null = null;
  let release!: (response: unknown) => void;
  const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(() => new Promise((r) => { release = r; }) as never);
  const client = createClient('https://api.test', { get: async () => saved, set: async (v) => { saved = v; }, clear: async () => { saved = null; } });
  try {
    const registering = client.session.signInAnonymously();
    const rejected = expect(registering).rejects.toMatchObject({ code: 'cancelled' });
    const forgetting = client.forget();
    release({ ok: true, json: async () => ({ data: { uid: 'old', deviceSecret: 'secret', accessToken: 'token', expiresAt: Date.now() + 3600000 } }) });
    await rejected; await forgetting;
    expect(await client.session.currentUid()).toBeNull();
    expect(saved).toBeNull();
  } finally { fetchMock.mockRestore(); }
});

test('reset discards an in-flight token refresh before it can issue an authenticated request', async () => {
  let saved: string | null = JSON.stringify({ uid: 'old', deviceSecret: 'secret' });
  let release!: (response: unknown) => void;
  const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(() => new Promise((r) => { release = r; }) as never);
  const client = createClient('https://api.test', { get: async () => saved, set: async (v) => { saved = v; }, clear: async () => { saved = null; } });
  try {
    const request = client.poll.get('/v1/me/groups');
    const rejected = expect(request).rejects.toMatchObject({ code: 'cancelled' });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    const forgetting = client.forget();
    release({ ok: true, json: async () => ({ data: { accessToken: 'token', expiresAt: Date.now() + 3600000 } }) });
    await rejected; await forgetting;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await client.session.currentUid()).toBeNull();
  } finally { fetchMock.mockRestore(); }
});
