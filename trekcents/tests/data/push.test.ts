import { rememberPushBinding, releaseStalePushBinding, startPushRegistration, type PushBinding, type PushPlatform, type PushToken } from '../../src/data/push';
import { wipeAllData } from '../../src/data/wipe';
import { openTestDb } from './harness';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function setup(over: Partial<PushPlatform> = {}) {
  const calls: unknown[][] = [];
  let listener: (t: PushToken) => void = () => {};
  let unsubscribed = false;
  const platform: PushPlatform = {
    ensureChannel: async () => undefined, permitted: async () => true, token: async () => ({ token: 'token-1' }),
    onTokenChange: (cb) => { listener = cb; return () => { unsubscribed = true; }; }, ...over,
  };
  const errors: unknown[] = [];
  const call = async (name: string, data: unknown) => { calls.push([name, data]); };
  return { platform, calls, errors, call, fire: (t: string | PushToken) => listener(typeof t === 'string' ? { token: t } : t), unsubscribed: () => unsubscribed };
}

test('sends the provider and APNs environment with the token, and keys de-duplication by the token alone', async () => {
  const s = setup({ token: async () => ({ token: 'apns-1', platform: 'apns', apnsEnv: 'sandbox' }) });
  startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  await flush();
  s.fire({ token: 'apns-1', platform: 'apns', apnsEnv: 'sandbox' });
  s.fire({ token: 'fcm-1', platform: 'fcm' });
  await flush();
  expect(s.calls).toEqual([
    ['v2RegisterPushToken', { token: 'apns-1', platform: 'apns', apnsEnv: 'sandbox' }],
    ['v2RegisterPushToken', { token: 'fcm-1', platform: 'fcm' }],
  ]);
});

test('registers the current token, then a changed one, but not the same token twice', async () => {
  const s = setup();
  startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  await flush();
  s.fire('token-1'); s.fire('token-2');
  await flush();
  expect(s.calls).toEqual([['v2RegisterPushToken', { token: 'token-1' }], ['v2RegisterPushToken', { token: 'token-2' }]]);
});

test('does not register the same token twice when listener and startup race', async () => {
  const s = setup();
  startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  s.fire('token-1');
  await flush();
  expect(s.calls).toEqual([['v2RegisterPushToken', { token: 'token-1' }]]);
});

test('retry registers once the user enables permission later, without re-prompting', async () => {
  const asks: boolean[] = [];
  let granted = false;
  const s = setup({ permitted: async (ask) => { asks.push(ask); return granted; } });
  const reg = startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  await flush();
  expect(s.calls).toEqual([]);
  granted = true;
  reg.retry();
  await flush();
  expect(asks).toEqual([true, false]);
  expect(s.calls).toEqual([['v2RegisterPushToken', { token: 'token-1' }]]);
});

test('stop releases the registered token', async () => {
  const s = setup();
  const stop = startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  await flush();
  stop();
  await flush();
  expect(s.calls.at(-1)).toEqual(['v2UnregisterPushToken', { token: 'token-1' }]);
});

test('does nothing when the user declines permission', async () => {
  const s = setup({ permitted: async () => false });
  startPushRegistration(s.call, s.platform, (e) => s.errors.push(e));
  await flush();
  expect(s.calls).toEqual([]);
});

test('reports failures instead of throwing, retries on the next token, and stop unsubscribes', async () => {
  let fail = true;
  const s = setup();
  const call = async (n: string, d: unknown) => { if (fail) throw new Error('offline'); s.calls.push([n, d]); };
  const stop = startPushRegistration(call, s.platform, (e) => s.errors.push(e));
  await flush();
  expect(s.errors).toHaveLength(1);
  fail = false;
  s.fire('token-1');
  await flush();
  expect(s.calls).toEqual([['v2RegisterPushToken', { token: 'token-1' }]]);
  stop();
  expect(s.unsubscribed()).toBe(true);
});

// Identity isolation item 10: a phone reset (possibly offline) releases the binding it left for its previous account.
describe('10. push binding release', () => {
  test('remembers the token for this account before registering it', async () => {
    const s = setup();
    const order: string[] = [];
    const call = async (n: string) => { order.push(n); };
    startPushRegistration(call, s.platform, (e) => s.errors.push(e), async (t) => { order.push(`remember ${t}`); });
    await flush();
    expect(order).toEqual(['remember token-1', 'v2RegisterPushToken']);
  });

  test('releases a binding left by another account, once, and keeps the current account\'s', async () => {
    const db = await openTestDb();
    const released: PushBinding[] = [];
    const release = async (b: PushBinding) => { released.push(b); };
    await rememberPushBinding(db, { token: 'token-1', uid: 'alice' });
    await releaseStalePushBinding(db, 'alice', release);
    expect(released).toEqual([]);
    // Reset offline: nobody is signed in now, and the server still sends Alice's pushes to this phone.
    await releaseStalePushBinding(db, null, release);
    await releaseStalePushBinding(db, null, release);
    expect(released).toEqual([{ token: 'token-1', uid: 'alice' }]);
  });

  test('a failed release is kept for the next attempt', async () => {
    const db = await openTestDb();
    await rememberPushBinding(db, { token: 'token-1', uid: 'alice' });
    await expect(releaseStalePushBinding(db, 'dave', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    const released: PushBinding[] = [];
    await releaseStalePushBinding(db, 'dave', async (b) => { released.push(b); });
    expect(released).toEqual([{ token: 'token-1', uid: 'alice' }]);
  });

  test('a new account registering meanwhile keeps its own record', async () => {
    const db = await openTestDb();
    await rememberPushBinding(db, { token: 'token-1', uid: 'alice' });
    await releaseStalePushBinding(db, 'dave', async () => { await rememberPushBinding(db, { token: 'token-1', uid: 'dave' }); });
    const released: PushBinding[] = [];
    await releaseStalePushBinding(db, null, async (b) => { released.push(b); });
    expect(released).toEqual([{ token: 'token-1', uid: 'dave' }]);
  });

  test('the record survives a wipe', async () => {
    const db = await openTestDb();
    await rememberPushBinding(db, { token: 'token-1', uid: 'alice' });
    await wipeAllData(db);
    const released: PushBinding[] = [];
    await releaseStalePushBinding(db, null, async (b) => { released.push(b); });
    expect(released).toHaveLength(1);
  });
});
