import { makeApp } from './testApp'; // first: it mocks AsyncStorage
// App review 2026-11-12 batch 6: the Invite sheet lists people without accounts with a one-tap Share, Join gets a Paste
// chip, Paste/Inbox use a top Back and one primary, Settings drops its duplicates and shows Account as ListGroups.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import React from 'react';
import { Share } from 'react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { JoinSheet } from '../../src/features/groups/JoinSheet';
import { InboxScreen } from '../../src/features/inbox/InboxScreen';
import { PasteScreen } from '../../src/features/capture/PasteScreen';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(), hasStringAsync: jest.fn(), setStringAsync: jest.fn() }));
const getString = Clipboard.getStringAsync as jest.Mock;
const TOKEN = 'abcdefghijklmnopqrstuv'; // 22 url-safe characters

beforeEach(async () => { await AsyncStorage.clear(); getString.mockReset(); });

function cloud() {
  const calls: [string, any][] = [];
  let n = 0;
  const call = async (name: string, data: any) => {
    calls.push([name, data]);
    if (name === 'v2CreateInvite') return { inviteId: `I${++n}`, token: `tok${n}abcdefghijklmnopqr`, expiresAt: Date.now() + 864e5 };
    if (name === 'v2ListInvites') return [];
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
    return {};
  };
  return { call, calls };
}

test('Invite sheet lists people without accounts, each with a Share of their own link', async () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  const c = cloud();
  const h = await makeApp({ role: 'owner', call: c.call });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('invite'));
  const sheet = await screen.findByTestId('invite-sheet');
  const people = await within(sheet).findByTestId('invite-people');
  expect(within(people).getByText('People already in the list')).toBeOnTheScreen();
  expect(within(sheet).getByText('Link for anyone')).toBeOnTheScreen();
  expect(within(sheet).getByText('They pick who they are; you confirm.')).toBeOnTheScreen();

  await user.press(within(people).getByTestId('invite-person-b'));
  await waitFor(() => expect(c.calls).toContainEqual(['v2CreateInvite', expect.objectContaining({ participantId: 'b', ttlHours: 24 })]));
  await waitFor(() => expect(share).toHaveBeenCalledWith({ message: expect.stringMatching(/^Hi B, join .* as yourself \(works for 24 hours\): .*tok1/) }));
  // Sharing again turns the earlier link off.
  await user.press(within(people).getByTestId('invite-person-b'));
  await waitFor(() => expect(c.calls).toContainEqual(['v2RevokeInvite', { groupId: 'g1', inviteId: 'I1' }]));
  share.mockRestore();
});

test('Join: the Paste chip reads the clipboard and finds the link inside a whole message', async () => {
  const previewed: string[] = [];
  const h = await makeApp({ call: async (name, data: any) => { if (name === 'v2PreviewInvite') { previewed.push(data.token); } return { groupName: 'Goa', peopleCount: 3, expiresAt: Date.now() + 864e5, role: 'editor', alreadyMember: false }; } });
  const user = userEvent.setup();
  await render(<JoinSheet visible onClose={jest.fn()} onJoined={jest.fn()} />, { wrapper: h.wrapper });
  getString.mockResolvedValueOnce('   ');
  await user.press(screen.getByTestId('join-paste'));
  expect(await screen.findByText('The clipboard is empty. Copy the invite message first.')).toBeOnTheScreen();
  getString.mockResolvedValueOnce('Hi! Join Goa on MoniSplit: https://monisplit.com/join/' + TOKEN + ' see you');
  await user.press(screen.getByTestId('join-paste'));
  expect(await screen.findByTestId('join-preview')).toBeOnTheScreen();
  expect(previewed).toEqual([TOKEN]);
});

test('Join: pasting something that is not an invite names the expected shapes', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<JoinSheet visible onClose={jest.fn()} onJoined={jest.fn()} />, { wrapper: h.wrapper });
  getString.mockResolvedValueOnce('lunch at 2?');
  await user.press(screen.getByTestId('join-paste'));
  expect(await screen.findByText('Paste the invite link you were sent, or type the 8-character group code.')).toBeOnTheScreen();
});

test('Paste screen: top Back, Review expense is the only filled button', async () => {
  const h = await makeApp();
  const user = userEvent.setup();
  await render(<PasteScreen />, { wrapper: h.wrapper });
  expect(screen.queryByTestId('paste-clear')).toBeNull();
  getString.mockResolvedValueOnce('INR 1,850.00 spent at UBER using card ending 1234.');
  await user.press(screen.getByTestId('paste-button'));
  await user.press(await screen.findByTestId('paste-clear'));
  expect(screen.getByTestId('paste-input')).toHaveDisplayValue('');
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  await user.press(screen.getByTestId('paste-cancel'));
  expect((router.back as jest.Mock).mock.calls.length + (router.replace as jest.Mock).mock.calls.length).toBeGreaterThan(0);
});

test('Inbox: Back is at the top and there is no bottom Back button', async () => {
  const h = await makeApp();
  await render(<InboxScreen />, { wrapper: h.wrapper });
  await screen.findByTestId('inbox-empty');
  const scroll = screen.getByTestId('inbox');
  const first = within(scroll).getAllByRole('button')[0]!;
  expect(first).toBe(within(scroll).getByTestId('inbox-back'));
  expect(within(scroll).getAllByRole('button', { name: 'Back' })).toHaveLength(1);
});

describe('Settings', () => {
  test('Share MoniSplit and Contact support appear once each; About keeps the QR code and privacy policy', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
    await user.press(screen.getByTestId('settings-about'));
    expect(screen.queryByTestId('about-share-app')).toBeNull();
    expect(screen.queryByTestId('about-contact')).toBeNull();
    expect(screen.getByTestId('about-show-qr')).toBeOnTheScreen();
    expect(screen.getByTestId('about-privacy-policy')).toBeOnTheScreen();
  });

  test('Payment details row says "Not set" with nothing saved', async () => {
    const h = await makeApp();
    await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Payment details' })).toHaveAccessibilityValue({ text: 'Not set' }));
  });

  test('Payment details row says "UPI set" when a UPI ID is saved', async () => {
    await AsyncStorage.setItem('monisplit.payHandles.v1', JSON.stringify({ upi: 'asha@okhdfcbank' }));
    const h = await makeApp();
    await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Payment details' })).toHaveAccessibilityValue({ text: 'UPI set' }));
  });

  test('Appearance has no repeated "Text size 85%" line; the chips carry the percent', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
    await user.press(screen.getByTestId('settings-appearance'));
    expect(screen.getByText('Text size')).toBeOnTheScreen();
    expect(screen.queryByText(/^Text size \d+%$/)).toBeNull();
    expect(screen.getByTestId('font-85')).toBeSelected();
  });

  test('Account: Sign out and Delete are danger rows in their own group', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
    await user.press(screen.getByTestId('settings-account'));
    expect(screen.getByText('Sign-in', { exact: true })).toBeOnTheScreen();
    expect(screen.getByTestId('sign-out')).toBeOnTheScreen();
    expect(screen.getByTestId('delete-account')).toBeOnTheScreen();
    expect(screen.queryByText('Delete account', { exact: true })).toBeNull(); // the old heading is gone
  });
});
