import { makeApp } from './testApp';
// View-only balance links: gated by the flag and role, create shows the URL once with a warning, revoke asks first.
import React from 'react';
import { Share } from 'react-native';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

let mockFlag = true;
jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) => f === 'guestLinks' && mockFlag,
}));


const TOKEN = 'abcdefghijklmnopqrstuv';

function fakeCloud() {
  const calls: Array<[string, unknown]> = [];
  let links: Array<{ linkId: string; mine: boolean; createdAt: number; expiresAt: number; revokedAt: number | null }> = [];
  const call = async (name: string, data: unknown) => {
    calls.push([name, data]);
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

beforeEach(() => { mockFlag = true; });

test('an editor creates a link, sees the warning and URL, and shares it', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const { user, cloud } = await open('editor');
  await openMore(user);
  await user.press(await screen.findByTestId('guest-links-open'));
  expect(await screen.findByText(/names and amounts, not individual expenses/)).toBeTruthy();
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
