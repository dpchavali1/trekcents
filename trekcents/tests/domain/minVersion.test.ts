import { refreshKillList } from '../../src/config/killSwitch';
import { isUpdateRequired } from '../../src/config/minVersion';

test('blocks only when the build is older than a valid minimum', () => {
  expect(isUpdateRequired('1.0.0', { minAppVersion: '1.0.1' })).toBe(true);
  expect(isUpdateRequired('1.9.0', { minAppVersion: '1.10.0' })).toBe(true); // numeric, not text, order
  expect(isUpdateRequired('0.9.9', { minAppVersion: '1' })).toBe(true);
  expect(isUpdateRequired('1.0.0', { minAppVersion: '1.0.0' })).toBe(false);
  expect(isUpdateRequired('1.2', { minAppVersion: '1.1.9' })).toBe(false);
  expect(isUpdateRequired('2.0.0', { minAppVersion: '1.9.9' })).toBe(false);
});

test('missing config or malformed versions never block', () => {
  for (const config of [null, undefined, {}, 'x', { minAppVersion: null }, { minAppVersion: '' }, { minAppVersion: 'latest' }, { minAppVersion: '1.2.3.4' }, { minAppVersion: 5 }]) {
    expect(isUpdateRequired('1.0.0', config)).toBe(false);
  }
  for (const current of [undefined, null, '', 'dev', '1.0.0-beta', 7]) expect(isUpdateRequired(current, { minAppVersion: '9.0.0' })).toBe(false);
});

test('refreshKillList hands the reply to onConfig; unreachable config never calls it', async () => {
  const seen: unknown[] = [];
  const base = { write: async () => {} };
  await refreshKillList({ ...base, fetchConfig: async () => ({ featuresOff: [], minAppVersion: '3.0.0' }), onConfig: (d) => seen.push(d) });
  expect(isUpdateRequired('1.0.0', seen[0])).toBe(true);
  await refreshKillList({ ...base, fetchConfig: async () => { throw new Error('offline'); }, onConfig: (d) => seen.push(d) });
  expect(seen).toHaveLength(1);
  await expect(refreshKillList({ ...base, fetchConfig: async () => ({ featuresOff: [] }), onConfig: () => { throw new Error('boom'); } })).resolves.toBeUndefined();
});
