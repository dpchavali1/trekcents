import { makeApp } from './testApp';
// View-only report links: gated by the flag and role (only the owner makes one, owner decision 11-12), create shows the URL once with a warning, revoke asks first.
import React from 'react';
import { Share } from 'react-native';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

let mockFlag = true;
jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) => f === 'guestLinks' && mockFlag,
}));
const mockSecure = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockSecure.set(k, v),
  deleteItemAsync: async (k: string) => void mockSecure.delete(k),
}));

const TOKEN = 'abcdefghijklmnopqrstuv';

function fakeCloud({ full = false } = {}) {
  const calls: Array<[string, unknown]> = [];
  let links: Array<{ linkId: string; mine: boolean; createdAt: number; expiresAt: number; revokedAt: number | null }> = [];
  const call = async (name: string, data: unknown) => {
    calls.push([name, data]);
    if (name === 'v2CreateGuestLink' && full) throw Object.assign(new Error('x'), { code: 'resource-exhausted', details: { code: 'LIMIT_REACHED' } });
    if (name === 'v2CreateGuestLink') {
      links = [{ linkId: 'L1', mine: true, createdAt: Date.now(), expiresAt: Date.now() + 30 * 864e5, revokedAt: null }];
      return { linkId: 'L1', token: TOKEN, expiresAt: links[0].expiresAt };
    }
    if (name === 'v2ListGuestLinks') return links;
    if (name === 'v2RevokeGuestLink') { links = []; return {}; }
    return {};
  };
  return { call, calls };
}

async function open(role: 'owner' | 'editor' | 'viewer', cloud = fakeCloud()) {
  const h = await makeApp({ role, call: cloud.call });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  return { user, cloud };
}

async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.press(await screen.findByTestId('group-more'));
}

beforeEach(() => { mockFlag = true; mockSecure.clear(); });
afterEach(() => { jest.restoreAllMocks(); });

test('the phone that made a link can share it again after reopening the sheet', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const { user } = await open('owner');
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  await user.press(await screen.findByTestId('guest-link-create'));
  await user.press(await screen.findByTestId('guest-link-reshare-L1'));
  expect(share).toHaveBeenLastCalledWith({ message: expect.stringContaining(`/g/${TOKEN}`) });
});

test('another phone (nothing stored) sees the link without "Share again"', async () => {
  const cloud = fakeCloud();
  await cloud.call('v2CreateGuestLink', {}); // made elsewhere
  const { user } = await open('editor', cloud);
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  expect(await screen.findByTestId('guest-link-revoke-L1')).toBeTruthy();
  expect(screen.queryByTestId('guest-link-reshare-L1')).toBeNull();
});

test('at the limit, the owner is told to revoke one', async () => {
  const { user } = await open('owner', fakeCloud({ full: true }));
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  await user.press(await screen.findByTestId('guest-link-create'));
  expect(await screen.findByText(/Revoke one to make another/)).toBeTruthy();
});

test('an editor cannot make a link: the sheet says only the owner can, and Export has no view-only link', async () => {
  const { user } = await open('editor');
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  expect(await screen.findByTestId('guest-link-owner-only')).toBeTruthy();
  expect(screen.queryByTestId('guest-link-create')).toBeNull();
  screen.unmount();
  const again = await open('editor');
  await openMore(again.user);
  await again.user.press(await screen.findByTestId('export-open'));
  expect(await screen.findByTestId('share-settlement')).toBeTruthy();
  expect(screen.queryByTestId('share-settlement-link')).toBeNull();
});

test('"Share with view-only link" warns before making a link, then reuses the link this phone made', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const { user, cloud } = await open('owner');
  await openMore(user);
  await user.press(await screen.findByTestId('export-open'));
  await user.press(await screen.findByTestId('share-settlement-link'));
  expect((await screen.findByTestId('share-link-confirm')).props.children).toMatch(/full report: balances and every expense/);
  expect(cloud.calls.some(([n]) => n === 'v2CreateGuestLink')).toBe(false);
  expect(share).not.toHaveBeenCalled();
  await user.press(await screen.findByTestId('share-link-confirm-yes'));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('share-link-confirm')).toBeNull();
  await user.press(await screen.findByTestId('share-settlement-link'));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  expect(cloud.calls.filter(([n]) => n === 'v2CreateGuestLink')).toHaveLength(1);
  expect(share).toHaveBeenLastCalledWith({ message: expect.stringContaining(`/g/${TOKEN}`) });
});

test('the owner creates a link, sees the warning and URL, and shares it', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const { user, cloud } = await open('owner');
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  expect(await screen.findByText(/full report: balances and every expense/)).toBeTruthy();
  await user.press(await screen.findByTestId('guest-link-create'));
  expect((await screen.findByTestId('guest-link-url')).props.children).toBe(`https://api.example.test/g/${TOKEN}`);
  expect(cloud.calls).toContainEqual(['v2CreateGuestLink', { groupId: 'g1', ttlDays: 30 }]);
  await user.press(await screen.findByTestId('guest-link-share'));
  expect(share).toHaveBeenCalledWith({ message: expect.stringContaining(`/g/${TOKEN}`) });
});

test('revoking asks for confirmation first', async () => {
  const { user, cloud } = await open('owner');
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  await user.press(await screen.findByTestId('guest-link-create'));
  await user.press(await screen.findByTestId('guest-link-revoke-L1'));
  expect(cloud.calls.some(([n]) => n === 'v2RevokeGuestLink')).toBe(false);
  await user.press(await screen.findByTestId('guest-link-revoke-confirm-L1'));
  await waitFor(() => expect(cloud.calls).toContainEqual(['v2RevokeGuestLink', { groupId: 'g1', linkId: 'L1' }]));
});

test('hidden for viewers and when the flag is off', async () => {
  const v = await open('viewer');
  await openMore(v.user);
  expect(screen.queryByTestId('guest-links-open')).toBeNull();
});

test('flag off hides the entry', async () => {
  mockFlag = false;
  const { user } = await open('owner');
  await openMore(user);
  expect(await screen.findByTestId('export-open')).toBeTruthy();
  expect(screen.queryByTestId('guest-links-open')).toBeNull();
});
