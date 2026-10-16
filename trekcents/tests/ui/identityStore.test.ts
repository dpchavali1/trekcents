import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, secureIdentityStoreAt } from '../../src/data/cloud';
import { environmentOf, storageNames } from '../../src/data/environment';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockSecure.set(k, v),
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));

const KEY = storageNames('production').identityKey;
const secureIdentityStore = secureIdentityStoreAt(KEY);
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

test('a staging build and a production build on one phone keep separate logins', async () => {
  const production = secureIdentityStoreAt(storageNames(environmentOf('https://monisplit.com')).identityKey);
  const staging = secureIdentityStoreAt(storageNames(environmentOf('https://staging.monisplit.com')).identityKey);
  await production.set('{"uid":"prod"}');
  expect(await staging.get()).toBeNull();
  await staging.set('{"uid":"stg"}');
  await staging.clear();
  expect(await production.get()).toBe('{"uid":"prod"}');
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

describe('recover', () => {
  const reply = (data: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => (ok ? { data } : data) }) as never;
  const slot = (initial: string | null) => {
    let saved = initial;
    return { get: async () => saved, set: async (v: string) => { saved = v; }, clear: async () => { saved = null; }, saved: () => saved };
  };
  const mk = (initial: string | null, stagedInitial: string | null = null) => {
    const live = slot(initial), staged = slot(stagedInitial);
    return { client: createClient('https://api.test', live, staged), saved: live.saved, staged: staged.saved };
  };

  test('stages the account until the switch commits it, then signs in as it', async () => {
    const t = mk(JSON.stringify({ uid: 'fresh', deviceSecret: 'fs' }));
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(reply({ accessToken: 'tok1', expiresAt: Date.now() + 3600000 })) // refresh as the fresh install
      .mockResolvedValueOnce(reply({ uid: 'acct', deviceSecret: 'new', accessToken: 'tok2', expiresAt: Date.now() + 3600000 }));
    try {
      expect(await t.client.recover('12345678')).toBe('acct');
      const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(url).toBe('https://api.test/v1/call/v2RecoverAccount');
      expect(JSON.parse(init.body as string)).toEqual({ code: '12345678' });
      // Until the old data is wiped, the live slot still holds the old identity and the new one only waits.
      expect(JSON.parse(t.saved()!).uid).toBe('fresh');
      expect(await t.client.credentials.stagedUid()).toBe('acct');
      await t.client.credentials.commitStaged();
      expect(JSON.parse(t.saved()!)).toEqual({ uid: 'acct', deviceSecret: 'new' });
      expect(t.staged()).toBeNull();
      expect(await t.client.session.currentUid()).toBe('acct');
      // The next request refreshes with the committed secret.
      fetchMock.mockResolvedValueOnce(reply({ accessToken: 'tok3', expiresAt: Date.now() + 3600000 })).mockResolvedValueOnce(reply({ ok: 1 }));
      await t.client.poll.get('/v1/me');
      expect(JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string)).toEqual({ uid: 'acct', deviceSecret: 'new' });
      expect((fetchMock.mock.calls[3][1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok3' });
    } finally { fetchMock.mockRestore(); }
  });

  test('registers a throwaway identity first when the phone has none', async () => {
    const t = mk(null);
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(reply({ uid: 'tmp', deviceSecret: 's', accessToken: 'tok1', expiresAt: Date.now() + 3600000 }))
      .mockResolvedValueOnce(reply({ uid: 'acct', deviceSecret: 'new', accessToken: 'tok2', expiresAt: Date.now() + 3600000 }));
    try {
      expect(await t.client.recover('12345678')).toBe('acct');
      expect((fetchMock.mock.calls[0] as [string])[0]).toBe('https://api.test/v1/auth/register');
      expect(JSON.parse(t.staged()!).uid).toBe('acct');
    } finally { fetchMock.mockRestore(); }
  });

  test('forget clears the staged slot too', async () => {
    const t = mk(JSON.stringify({ uid: 'a', deviceSecret: 's' }), JSON.stringify({ uid: 'b', deviceSecret: 't' }));
    await t.client.forget();
    expect([t.saved(), t.staged()]).toEqual([null, null]);
  });

  test('a rejected code leaves the stored identity alone', async () => {
    const before = JSON.stringify({ uid: 'fresh', deviceSecret: 'fs' });
    const t = mk(before);
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(reply({ accessToken: 'tok1', expiresAt: Date.now() + 3600000 }))
      .mockResolvedValueOnce(reply({ error: { status: 'not-found', message: 'no', details: { code: 'RECOVERY_CODE_INVALID' } } }, false));
    try {
      await expect(t.client.recover('00000000')).rejects.toMatchObject({ details: { code: 'RECOVERY_CODE_INVALID' } });
      expect(t.saved()).toBe(before);
      expect(t.staged()).toBeNull();
    } finally { fetchMock.mockRestore(); }
  });
});

describe('14. a call can name the account it was made for', () => {
  const reply = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) }) as never;
  const live = { get: async () => JSON.stringify({ uid: 'u1', deviceSecret: 's' }), set: async () => {}, clear: async () => {} };
  const none = { get: async () => null, set: async () => {}, clear: async () => {} };

  test('sends X-Expected-Account only when the caller gives one', async () => {
    const client = createClient('https://api.test', live, none);
    const fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(reply({ accessToken: 'tok', expiresAt: Date.now() + 3600000 }))
      .mockResolvedValue(reply({ ok: 1 }));
    try {
      await client.call('v2CreateExpense', {}, 'u0');
      await client.call('v2ListMembers', {});
      expect((fetchMock.mock.calls[1][1] as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok', 'X-Expected-Account': 'u0' });
      expect((fetchMock.mock.calls[2][1] as RequestInit).headers).not.toHaveProperty('X-Expected-Account');
    } finally { fetchMock.mockRestore(); }
  });
});
