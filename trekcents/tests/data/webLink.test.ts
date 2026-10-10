import { formatLinkCode, requestWebLinkCode } from '../../src/data/webLink';

test('asks the Worker for a code and returns it with its expiry', async () => {
  const calls: unknown[][] = [];
  const call = async (name: string, data: unknown) => { calls.push([name, data]); return { code: '12345678', expiresAt: 1_700_000_300_000 }; };
  expect(await requestWebLinkCode(call)).toEqual({ code: '12345678', expiresAt: 1_700_000_300_000 });
  expect(calls).toEqual([['v2CreateWebLinkCode', {}]]);
});

test('rejects an answer that is not an 8-digit code', async () => {
  await expect(requestWebLinkCode(async () => ({ code: 'abc', expiresAt: 1 }))).rejects.toThrow();
  await expect(requestWebLinkCode(async () => null)).rejects.toThrow();
});

test('groups the code in fours so it is easy to read out', () => {
  expect(formatLinkCode('12345678')).toBe('1234 5678');
});
