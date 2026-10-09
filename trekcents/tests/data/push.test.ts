import { startPushRegistration, type PushPlatform } from '../../src/data/push';

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function setup(over: Partial<PushPlatform> = {}) {
  const calls: unknown[][] = [];
  let listener: (t: string) => void = () => {};
  let unsubscribed = false;
  const platform: PushPlatform = {
    ensureChannel: async () => undefined, permitted: async () => true, token: async () => 'token-1',
    onTokenChange: (cb) => { listener = cb; return () => { unsubscribed = true; }; }, ...over,
  };
  const errors: unknown[] = [];
  const call = async (name: string, data: unknown) => { calls.push([name, data]); };
  return { platform, calls, errors, call, fire: (t: string) => listener(t), unsubscribed: () => unsubscribed };
}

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
