// Identity isolation 2.4: the phone's client holds either a device secret or a native session. A session's refresh
// secret rotates on every refresh, so the new one must be saved; email sign-in stages the session, never commits it.
import { createClient, REFRESH_BUSY_MS, type IdentityStore } from '../../src/data/cloud';
import { cloudErrorMessage, toCommandErrorCode } from '../../src/data/session';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-secure-store', () => ({}));

const slot = (value: string | null = null) => {
  const s = { value, get: async () => s.value, set: async (v: string) => void (s.value = v), clear: async () => void (s.value = null) };
  return s satisfies IdentityStore;
};
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) });
const fail = (status: number, code: string, s = 'unauthenticated') => ({ ok: false, status, json: async () => ({ error: { status: s, message: code, details: { code } } }) });
const limited = () => fail(429, 'RATE_LIMITED', 'resource-exhausted');
const fetchMock = jest.fn();
beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as unknown as typeof fetch; });
const sent = (i: number) => ({ url: fetchMock.mock.calls[i][0] as string, body: JSON.parse(fetchMock.mock.calls[i][1].body as string), auth: fetchMock.mock.calls[i][1].headers?.Authorization });
const session = (refreshToken: string, token = `at-${refreshToken}`) => ({ uid: 'acct', sessionId: 's1', refreshToken, accessToken: token, expiresAt: Date.now() + 3600_000 });

test('a session credential refreshes through the session route and saves the rotated secret before using the token', async () => {
  const store = slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' }));
  const c = createClient('https://api.test', store, slot());
  fetchMock.mockResolvedValueOnce(ok(session('r2'))).mockResolvedValueOnce(ok({ fine: true }));
  expect(await c.call('v2ListMembers', {})).toEqual({ fine: true });
  expect(sent(0)).toMatchObject({ url: 'https://api.test/v1/auth/session/refresh', body: { sessionId: 's1', refreshToken: 'r1' } });
  expect(JSON.parse(store.value!)).toEqual({ uid: 'acct', sessionId: 's1', refreshToken: 'r2' });
  expect(sent(1).auth).toBe('Bearer at-r2');
});

test('a device credential still refreshes the old way', async () => {
  const store = slot(JSON.stringify({ uid: 'dev', deviceSecret: 'ds' }));
  const c = createClient('https://api.test', store, slot());
  fetchMock.mockResolvedValueOnce(ok({ accessToken: 't', expiresAt: Date.now() + 3600_000 })).mockResolvedValueOnce(ok({}));
  await c.call('v2ListMembers', {});
  expect(sent(0)).toMatchObject({ url: 'https://api.test/v1/auth/refresh', body: { uid: 'dev', deviceSecret: 'ds' } });
  expect(JSON.parse(store.value!)).toEqual({ uid: 'dev', deviceSecret: 'ds' });
});

test('a revoked session surfaces as sign-in required and keeps nothing new', async () => {
  const store = slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'old' }));
  const c = createClient('https://api.test', store, slot());
  fetchMock.mockResolvedValue(fail(401, 'AUTH_REQUIRED'));
  await expect(c.call('v2ListMembers', {})).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
  expect(JSON.parse(store.value!).refreshToken).toBe('old');
});

test('email verify stages the session; the live credential is untouched until the switch commits it', async () => {
  const store = slot(JSON.stringify({ uid: 'dev', deviceSecret: 'ds' }));
  const staged = slot(JSON.stringify({ uid: 'abandoned', deviceSecret: 'x' }));
  const c = createClient('https://api.test', store, staged);
  fetchMock.mockResolvedValueOnce(ok({ sent: true })).mockResolvedValueOnce(ok(session('r1')));
  await c.emailSignIn.start('a@example.test');
  expect(await c.emailSignIn.verify('a@example.test', '123456')).toBe('acct');
  expect(sent(1)).toMatchObject({ url: 'https://api.test/v1/auth/email/verify', body: { email: 'a@example.test', code: '123456' } });
  expect(JSON.parse(store.value!)).toEqual({ uid: 'dev', deviceSecret: 'ds' });
  expect(JSON.parse(staged.value!)).toEqual({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' });
  await c.credentials.commitStaged();
  expect(await c.credentials.currentUid()).toBe('acct');
});

test('a failed verify clears an abandoned staged credential so no later switch can commit it', async () => {
  const staged = slot(JSON.stringify({ uid: 'abandoned', deviceSecret: 'x' }));
  const c = createClient('https://api.test', slot(), staged);
  fetchMock.mockResolvedValueOnce(fail(401, 'AUTH_REQUIRED'));
  await expect(c.emailSignIn.verify('a@example.test', '000000')).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
  expect(staged.value).toBeNull();
});

test('revokeSession posts the live token to the logout route', async () => {
  const store = slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' }));
  const c = createClient('https://api.test', store, slot());
  fetchMock.mockResolvedValueOnce(ok(session('r2'))).mockResolvedValueOnce(ok({ signedOut: true }));
  await c.revokeSession();
  expect(fetchMock.mock.calls[1][0]).toBe('https://api.test/v1/auth/session/logout');
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer at-r2');
});

test('revokeSession is a no-op for a device credential and for a session the server already ended', async () => {
  await createClient('https://api.test', slot(JSON.stringify({ uid: 'dev', deviceSecret: 'ds' })), slot()).revokeSession();
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValue(fail(401, 'AUTH_REQUIRED'));
  await createClient('https://api.test', slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' })), slot()).revokeSession();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('revokeSession throws when the server cannot be reached, so the caller keeps the credential', async () => {
  const store = slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' }));
  const c = createClient('https://api.test', store, slot());
  fetchMock.mockRejectedValue(new TypeError('Network request failed'));
  await expect(c.revokeSession()).rejects.toBeDefined();
  expect(store.value).not.toBeNull();
});

test('the request timeout covers a stalled response body, so a refresh stuck after headers fails as a retryable timeout', async () => {
  jest.useFakeTimers();
  try {
    const c = createClient('https://api.test', slot(JSON.stringify({ uid: 'dev', deviceSecret: 'ds' })), slot());
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: () => new Promise(() => {}) }); // headers, then nothing
    const settled = expect(c.call('v2ListMembers', {})).rejects.toMatchObject({ code: 'timeout' });
    await jest.advanceTimersByTimeAsync(20_000);
    await settled;
  } finally {
    jest.useRealTimers();
  }
});

// docs/REFRESH_LOOP_PROGRESS.md: a refused or rate-limited refresh must not turn every request into more refreshes.
describe('refresh loop', () => {
  const sessionSlot = () => slot(JSON.stringify({ uid: 'acct', sessionId: 's1', refreshToken: 'r1' }));
  const urls = () => fetchMock.mock.calls.map((c) => c[0] as string);

  test('a refused refresh is not retried, and later calls fail fast without the network until the identity changes', async () => {
    const store = sessionSlot();
    const staged = slot(JSON.stringify({ uid: 'acct2', sessionId: 's2', refreshToken: 'n1' }));
    const c = createClient('https://api.test', store, staged);
    fetchMock.mockResolvedValue(fail(401, 'AUTH_REQUIRED'));
    await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
    expect(urls()).toEqual(['https://api.test/v1/auth/session/refresh']);
    await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
    await expect(c.poll.get('/v1/me/groups')).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await c.credentials.commitStaged(); // signing in again clears the refusal
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(ok({ ...session('n2'), uid: 'acct2', sessionId: 's2' })).mockResolvedValueOnce(ok({ fine: true }));
    expect(await c.call('v2GetHistory', {})).toEqual({ fine: true });
  });

  test('an endpoint 401 still earns one forced refresh; a refusal there ends it without retrying the endpoint', async () => {
    const c = createClient('https://api.test', sessionSlot(), slot());
    fetchMock
      .mockResolvedValueOnce(ok(session('r2')))
      .mockResolvedValueOnce(fail(401, 'AUTH_REQUIRED')) // endpoint: session revoked
      .mockResolvedValueOnce(fail(401, 'AUTH_REQUIRED')); // forced refresh refused
    await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
    expect(urls()).toEqual([
      'https://api.test/v1/auth/session/refresh', 'https://api.test/v1/call/v2GetHistory', 'https://api.test/v1/auth/session/refresh',
    ]);
    await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'AUTH_REQUIRED' } });
    expect(fetchMock).toHaveBeenCalledTimes(3); // the cached token was dropped too
  });

  test('a rate-limited refresh backs off: neutral SERVICE_BUSY copy, no refresh until the wait is over, doubling on repeat', async () => {
    const t0 = Date.now();
    const now = jest.spyOn(Date, 'now').mockReturnValue(t0);
    try {
      const c = createClient('https://api.test', slot(JSON.stringify({ uid: 'dev', deviceSecret: 'ds' })), slot());
      fetchMock.mockResolvedValue(limited());
      const first = await c.call('v2GetHistory', {}).catch((e) => e);
      expect(first).toMatchObject({ code: 'unavailable', details: { code: 'SERVICE_BUSY' } });
      const code = toCommandErrorCode(first);
      expect(code).toBe('SERVICE_BUSY');
      expect(cloudErrorMessage(code)).not.toMatch(/too many|attempts/i);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now.mockReturnValue(t0 + REFRESH_BUSY_MS - 1);
      await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'SERVICE_BUSY' } });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now.mockReturnValue(t0 + REFRESH_BUSY_MS);
      await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'SERVICE_BUSY' } });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      now.mockReturnValue(t0 + 2 * REFRESH_BUSY_MS + 1); // second wait is twice as long
      await expect(c.call('v2GetHistory', {})).rejects.toMatchObject({ details: { code: 'SERVICE_BUSY' } });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      now.mockReturnValue(t0 + 3 * REFRESH_BUSY_MS);
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(ok({ accessToken: 't', expiresAt: t0 + 10 * 3600_000 })).mockResolvedValueOnce(ok({ fine: true }));
      expect(await c.call('v2GetHistory', {})).toEqual({ fine: true });
    } finally {
      now.mockRestore();
    }
  });
});
