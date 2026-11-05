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
  await rememberGuestLink('u1', 'g1', link('a'));
  await rememberGuestLink('u1', 'g1', link('b'));
  await rememberGuestLink('u1', 'g1', link('c'));
  await rememberGuestLink('u1', 'g1', link('d'));
  expect(mockOptions.every((o) => (o as { keychainAccessible: string }).keychainAccessible === 'this-device-only')).toBe(true);

  const server = [info('a'), info('b', { revokedAt: NOW - 1 }), info('c', { expiresAt: NOW - 1 })]; // d: not listed at all
  expect((await liveStoredLinks('u1', 'g1', server, NOW)).map((l) => l.linkId)).toEqual(['a']);
  // Pruned from storage, not just filtered: a later read with a more generous list doesn't bring them back.
  expect((await liveStoredLinks('u1', 'g1', [info('a'), info('b'), info('c'), info('d')], NOW)).map((l) => l.linkId)).toEqual(['a']);
});

test('is scoped by uid and group', async () => {
  await rememberGuestLink('u1', 'g1', link('a'));
  expect(await liveStoredLinks('u2', 'g1', [info('a')], NOW)).toEqual([]);
  expect(await liveStoredLinks('u1', 'g2', [info('a')], NOW)).toEqual([]);
});

test('reuses only a link with a week or more left, the one lasting longest', async () => {
  const near = link('near', NOW + MIN_REUSE_MS - 1);
  expect(reusableLink([near], NOW)).toBeNull();
  const far = link('far', NOW + 20 * DAY);
  await rememberGuestLink('u1', 'g1', near);
  await rememberGuestLink('u1', 'g1', far);
  const live = await liveStoredLinks('u1', 'g1', [info('near', { expiresAt: near.expiresAt }), info('far', { expiresAt: far.expiresAt })], NOW);
  expect(reusableLink(live, NOW)?.linkId).toBe('far');
});

test('sign-out clears every stored link on the phone', async () => {
  await rememberGuestLink('u1', 'g1', link('a'));
  await rememberGuestLink('u1', 'g2', link('b'));
  await clearGuestLinks();
  expect(mockSecure.size).toBe(0);
  expect(await liveStoredLinks('u1', 'g1', [info('a')], NOW)).toEqual([]);
});
