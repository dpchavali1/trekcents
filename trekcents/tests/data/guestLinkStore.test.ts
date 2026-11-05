// View-only links kept on the phone that made them: this device only, per uid and group, pruned to the server's list,
// cleared on sign-out.
const mockSecure = new Map<string, string>();
const mockOptions: unknown[] = [];
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string, o: unknown) => { mockOptions.push(o); mockSecure.set(k, v); },
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));

import { clearGuestLinks, liveStoredLinks, MIN_REUSE_MS, rememberGuestLink, reusableLink } from '../../src/data/guestLinkStore';
import type { GuestLinkInfo } from '../../src/data/groupActions';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const info = (linkId: string, over: Partial<GuestLinkInfo> = {}): GuestLinkInfo =>
  ({ linkId, mine: true, createdAt: NOW - DAY, expiresAt: NOW + 30 * DAY, revokedAt: null, ...over });
const link = (linkId: string, expiresAt = NOW + 30 * DAY) => ({ linkId, url: `https://api.test/g/tok-${linkId}`, expiresAt });

beforeEach(() => { mockSecure.clear(); mockOptions.length = 0; });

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
