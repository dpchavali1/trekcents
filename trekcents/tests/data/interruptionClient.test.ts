// Hardening step 4 (interruption tests): a request sent as account A whose answer arrives after the phone switched to B.
// Real createClient with in-memory credential slots; only fetch is faked, and each answer is released by hand.
import { createClient, type IdentityStore } from '../../src/data/cloud';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-secure-store', () => ({}));

const slot = (value: string | null = null) => {
  const s = { value, get: async () => s.value, set: async (v: string) => void (s.value = v), clear: async () => void (s.value = null) };
  return s satisfies IdentityStore;
};
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) });
const fail = (status: number, code: string) => ({ ok: false, status, json: async () => ({ error: { status: 'unauthenticated', message: code, details: { code } } }) });
const later = Date.now() + 3600_000;
const A = { uid: 'acctA', sessionId: 'sA', refreshToken: 'rA' };
const B = { uid: 'acctB', sessionId: 'sB', refreshToken: 'rB' };

const fetchMock = jest.fn();
beforeEach(() => { fetchMock.mockReset(); global.fetch = fetchMock as unknown as typeof fetch; });
const urls = () => fetchMock.mock.calls.map((c) => c[0] as string);
const auths = () => fetchMock.mock.calls.map((c) => c[1].headers?.Authorization as string | undefined);

// A client signed in as A with a fresh token, and B's session staged (as email sign-in leaves it before the switch).
async function signedInAsA() {
  const store = slot(JSON.stringify(A));
  const staged = slot(JSON.stringify(B));
  const c = createClient('https://api.test', store, staged);
  fetchMock.mockResolvedValueOnce(ok({ ...A, refreshToken: 'rA2', accessToken: 'at-A', expiresAt: later }));
  fetchMock.mockResolvedValueOnce(ok({ warm: true }));
  await c.call('v2ListMembers', {});
  return { c, store };
}

// The next fetch hangs until release() is called with its response.
function heldResponse() {
  let release!: (r: unknown) => void;
  fetchMock.mockImplementationOnce(() => new Promise((res) => { release = res; }));
  return (r: unknown) => release(r);
}
const flush = () => new Promise((r) => setTimeout(r, 0));

test("a request A sent that answers after the switch to B is not handed back as B's result", async () => {
  const { c } = await signedInAsA();
  const release = heldResponse();
  const inFlight = c.call('v2ListMembers', { groupId: 'gA' });
  await flush();
  await c.credentials.commitStaged();
  release(ok({ members: ['A-only'] }));
  await expect(inFlight).rejects.toMatchObject({ code: 'cancelled' });
});

test("a stale 401 from A's request after the switch neither refreshes nor locks out B", async () => {
  const { c, store } = await signedInAsA();
  const release = heldResponse();
  const inFlight = c.call('v2ListMembers', { groupId: 'gA' });
  await flush();
  await c.credentials.commitStaged();
  const before = fetchMock.mock.calls.length;
  release(fail(401, 'AUTH_REQUIRED'));
  await expect(inFlight).rejects.toMatchObject({ code: 'cancelled' });
  // No refresh was sent for A's 401: B's stored credential is exactly what sign-in staged.
  expect(fetchMock.mock.calls.length).toBe(before);
  expect(JSON.parse(store.value!)).toEqual(B);
  // B goes on working: it refreshes with its own session and its calls carry its own token.
  fetchMock.mockResolvedValueOnce(ok({ ...B, refreshToken: 'rB2', accessToken: 'at-B', expiresAt: later }));
  fetchMock.mockResolvedValueOnce(ok({ fine: true }));
  await expect(c.call('v2ListMembers', {})).resolves.toEqual({ fine: true });
  expect(urls().slice(before)).toEqual(['https://api.test/v1/auth/session/refresh', 'https://api.test/v1/call/v2ListMembers']);
  expect(auths().at(-1)).toBe('Bearer at-B');
});

test("A's refresh answering after the switch does not overwrite B's credential", async () => {
  const store = slot(JSON.stringify(A));
  const c = createClient('https://api.test', store, slot(JSON.stringify(B)));
  const release = heldResponse(); // A's refresh
  const inFlight = c.call('v2ListMembers', {});
  await flush();
  await c.credentials.commitStaged();
  release(ok({ ...A, refreshToken: 'rA2', accessToken: 'at-A', expiresAt: later }));
  await expect(inFlight).rejects.toMatchObject({ code: 'cancelled' });
  expect(JSON.parse(store.value!)).toEqual(B);
});
