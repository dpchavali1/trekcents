// View-only links kept on the phone that made them: this device only, per uid and group, pruned to the server's list,
// cleared on sign-out.
const mockSecure = new Map<string, string>();
const mockOptions: unknown[] = [];
const mockFail = { get: new Set<string>(), del: new Set<string>(), set: new Set<string>() };
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
  getItemAsync: async (k: string) => { if (mockFail.get.has(k)) throw new Error('keychain locked'); return mockSecure.get(k) ?? null; },
  setItemAsync: async (k: string, v: string, o: unknown) => { if (mockFail.set.has(k)) throw new Error('keychain full'); mockOptions.push(o); mockSecure.set(k, v); },
  deleteItemAsync: async (k: string) => { if (mockFail.del.has(k)) throw new Error('keychain locked'); mockSecure.delete(k); },
}));

import { clearGuestLinks, liveStoredLinks, MIN_REUSE_MS, rememberGuestLink, reusableLink } from '../../src/data/guestLinkStore';
import type { GuestLinkInfo } from '../../src/data/groupActions';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const info = (linkId: string, over: Partial<GuestLinkInfo> = {}): GuestLinkInfo =>
  ({ linkId, mine: true, createdAt: NOW - DAY, expiresAt: NOW + 30 * DAY, revokedAt: null, ...over });
const link = (linkId: string, expiresAt = NOW + 30 * DAY) => ({ linkId, url: `https://api.test/g/tok-${linkId}`, expiresAt });

beforeEach(() => { mockSecure.clear(); mockOptions.length = 0; mockFail.get.clear(); mockFail.del.clear(); mockFail.set.clear(); });

test('stores this-device-only, and returns only links the server still lists as live and mine', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  await rememberGuestLink('u1', 'g1', link('b'), NOW - DAY);
  await rememberGuestLink('u1', 'g1', link('c'), NOW - DAY);
  await rememberGuestLink('u1', 'g1', link('d'), NOW - DAY);
  expect(mockOptions.every((o) => (o as { keychainAccessible: string }).keychainAccessible === 'this-device-only')).toBe(true);

  const server = [info('a'), info('b', { revokedAt: NOW - 1 }), info('c', { expiresAt: NOW - 1 })]; // d: not listed at all
  expect((await liveStoredLinks('u1', 'g1', server, NOW, NOW)).map((l) => l.linkId)).toEqual(['a']);
  // Pruned from storage, not just filtered: a later read with a more generous list doesn't bring them back.
  expect((await liveStoredLinks('u1', 'g1', [info('a'), info('b'), info('c'), info('d')], NOW, NOW)).map((l) => l.linkId)).toEqual(['a']);
});

test('is scoped by uid and group', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  expect(await liveStoredLinks('u2', 'g1', [info('a')], NOW, NOW)).toEqual([]);
  expect(await liveStoredLinks('u1', 'g2', [info('a')], NOW, NOW)).toEqual([]);
});

test('reuses only a link with a week or more left, the one lasting longest', async () => {
  const near = link('near', NOW + MIN_REUSE_MS - 1);
  expect(reusableLink([near], NOW)).toBeNull();
  const far = link('far', NOW + 20 * DAY);
  await rememberGuestLink('u1', 'g1', near, NOW - DAY);
  await rememberGuestLink('u1', 'g1', far, NOW - DAY);
  const live = await liveStoredLinks('u1', 'g1', [info('near', { expiresAt: near.expiresAt }), info('far', { expiresAt: far.expiresAt })], NOW, NOW);
  expect(reusableLink(live, NOW)?.linkId).toBe('far');
});

test('sign-out clears every stored link on the phone', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  await rememberGuestLink('u1', 'g2', link('b'), NOW - DAY);
  await clearGuestLinks();
  expect(mockSecure.size).toBe(0);
  expect(await liveStoredLinks('u1', 'g1', [info('a')], NOW, NOW)).toEqual([]);
});

// Account switch / deletion relies on this failing loudly (the switch stays journaled and retries).
test('clearing fails when the index cannot be read, and deletes nothing it cannot account for', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  mockFail.get.add('guestlinks.index');
  await expect(clearGuestLinks()).rejects.toThrow();
  mockFail.get.clear();
  await clearGuestLinks(); // the retry finds the link
  expect(mockSecure.size).toBe(0);
});

test('a link that fails to delete stays in the index so a retry can still find it', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  await rememberGuestLink('u1', 'g2', link('b'), NOW - DAY);
  mockFail.del.add('guestlinks.u1.g1');
  await expect(clearGuestLinks()).rejects.toThrow();
  expect(mockSecure.has('guestlinks.u1.g2')).toBe(false); // the rest was still cleared
  expect(JSON.parse(mockSecure.get('guestlinks.index')!)).toEqual(['guestlinks.u1.g1']);
  mockFail.del.clear();
  await clearGuestLinks();
  expect(mockSecure.size).toBe(0);
});

test('a list requested before a link was saved does not delete it (slow first load racing a create)', async () => {
  const listedAt = NOW;
  await rememberGuestLink('u1', 'g1', link('new'), NOW + 5); // created while the list was in flight
  expect(await liveStoredLinks('u1', 'g1', [], NOW + 10, listedAt)).toEqual([]); // stale reply: not offered...
  // ...but still stored, so the next, fresh list finds it.
  expect((await liveStoredLinks('u1', 'g1', [info('new')], NOW + 20, NOW + 15)).map((l) => l.linkId)).toEqual(['new']);
  // A list requested after the save that still lacks it does prune it.
  expect(await liveStoredLinks('u1', 'g1', [], NOW + 30, NOW + 25)).toEqual([]);
  expect(await liveStoredLinks('u1', 'g1', [info('new')], NOW + 40, NOW + 35)).toEqual([]);
});

test('a link is not stored when its index entry cannot be written, so clearing never misses a stored link', async () => {
  mockFail.set.add('guestlinks.index');
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY); // best effort: does not throw
  expect(mockSecure.has('guestlinks.u1.g1')).toBe(false);
  mockFail.set.clear();
  await clearGuestLinks();
  expect([...mockSecure.keys()]).toEqual([]);
});

test('a link is not stored when the index cannot be read', async () => {
  await rememberGuestLink('u1', 'g1', link('a'), NOW - DAY);
  mockFail.get.add('guestlinks.index');
  await rememberGuestLink('u1', 'g2', link('b'), NOW - DAY);
  expect(mockSecure.has('guestlinks.u1.g2')).toBe(false);
});

test('links saved at the same time for different groups all land in the index, and a clear in between misses none', async () => {
  const saves = ['g1', 'g2', 'g3'].map((g, i) => rememberGuestLink('u1', g, link(`l${i}`), NOW - DAY));
  const cleared = clearGuestLinks();
  const later = rememberGuestLink('u1', 'g4', link('l4'), NOW - DAY);
  await Promise.all([...saves, cleared, later]);
  // The clear ran after the first three saves and before the fourth: only g4 is left, and it is indexed.
  expect([...mockSecure.keys()].sort()).toEqual(['guestlinks.index', 'guestlinks.u1.g4']);
  expect(JSON.parse(mockSecure.get('guestlinks.index')!)).toEqual(['guestlinks.u1.g4']);
});
