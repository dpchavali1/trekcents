import { makeApp } from './testApp';
// Review 11-12 M1: "Make a new link" turns the previous group invite off, and the sheet lists live links with Revoke.
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

type Invite = { inviteId: string; mine: boolean; createdAt: number; expiresAt: number; maxUses: number; uses: number; revokedAt: number | null; participantId: string | null };

function fakeCloud(initial: Invite[] = [], opts: { failRevoke?: boolean; failList?: boolean } = {}) {
  const calls: [string, any][] = [];
  let invites = [...initial];
  let n = 0;
  const call = async (name: string, data: any) => {
    calls.push([name, data]);
    if (name === 'v2CreateInvite') {
      const inviteId = `I${++n}`;
      invites = [{ inviteId, mine: true, createdAt: Date.now(), expiresAt: Date.now() + 7 * 864e5, maxUses: 10, uses: 0, revokedAt: null, participantId: null }, ...invites];
      return { inviteId, token: `tok${n}abcdefghijklmnopqr`, expiresAt: invites[0]!.expiresAt };
    }
    if (name === 'v2ListInvites' && opts.failList) { opts.failList = false; throw Object.assign(new Error('x'), { details: { code: 'ACCESS_DENIED' } }); }
    if (name === 'v2ListInvites') return invites;
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
    if (name === 'v2RevokeInvite' && opts.failRevoke) throw Object.assign(new Error('offline'), { details: { code: 'OFFLINE' } });
    if (name === 'v2RevokeInvite') { invites = invites.map((i) => (i.inviteId === data.inviteId ? { ...i, revokedAt: Date.now() } : i)); return { inviteId: data.inviteId }; }
    return {};
  };
  return { call, calls };
}

async function openInvite(cloud: ReturnType<typeof fakeCloud>) {
  const h = await makeApp({ role: 'owner', call: cloud.call });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('invite'));
  await screen.findByTestId('invite-sheet');
  return user;
}

test('"Make a new link" revokes the link it replaces', async () => {
  const cloud = fakeCloud();
  const user = await openInvite(cloud);
  await user.press(await screen.findByTestId('invite-create'));
  await screen.findByTestId('invite-link');
  expect(cloud.calls.some(([n]) => n === 'v2RevokeInvite')).toBe(false);
  await user.press(screen.getByTestId('invite-new'));
  await waitFor(() => expect(cloud.calls).toContainEqual(['v2RevokeInvite', { groupId: 'g1', inviteId: 'I1' }]));
  await waitFor(() => expect(screen.getByTestId('invite-link').props.children).toMatch(/tok2/));
  expect(await screen.findByTestId('invite-revoke-I2')).toBeTruthy();
  expect(screen.queryByTestId('invite-revoke-I1')).toBeNull();
});

test('"Make a new link" says so when the old link could not be turned off, and keeps it revocable', async () => {
  const cloud = fakeCloud([], { failRevoke: true });
  const user = await openInvite(cloud);
  await user.press(await screen.findByTestId('invite-create'));
  await screen.findByTestId('invite-link');
  await user.press(screen.getByTestId('invite-new'));
  await screen.findByTestId('invite-old-still-on');
  expect(screen.getByTestId('invite-link').props.children).toMatch(/tok2/);
  expect(await screen.findByTestId('invite-revoke-I1')).toBeTruthy();
});

test('live group links are listed and revoke asks first; one-person, used-up and expired links are left out', async () => {
  // The app's test clock reads 1_000_000 ms.
  const base = { mine: true, createdAt: 500_000, maxUses: 10, uses: 0, revokedAt: null, participantId: null };
  const LATER = Date.now() + 864e5;
  const cloud = fakeCloud([
    { ...base, inviteId: 'live', expiresAt: LATER },
    { ...base, inviteId: 'person', expiresAt: LATER, participantId: 'b', maxUses: 1 },
    { ...base, inviteId: 'full', expiresAt: LATER, uses: 10 },
    { ...base, inviteId: 'old', expiresAt: 900_000 },
  ]);
  const user = await openInvite(cloud);
  await user.press(await screen.findByTestId('invite-revoke-live'));
  for (const id of ['person', 'full', 'old']) expect(screen.queryByTestId(`invite-revoke-${id}`)).toBeNull();
  expect(cloud.calls.some(([n]) => n === 'v2RevokeInvite')).toBe(false);
  await user.press(await screen.findByTestId('invite-revoke-confirm-live'));
  await waitFor(() => expect(cloud.calls).toContainEqual(['v2RevokeInvite', { groupId: 'g1', inviteId: 'live' }]));
  await waitFor(() => expect(screen.queryByTestId('invite-revoke-live')).toBeNull());
});

test('a failed invite list says so and can be tried again (M3)', async () => {
  const cloud = fakeCloud([], { failList: true });
  const user = await openInvite(cloud);
  expect(await screen.findByText(/Couldn't load your invite links/)).toBeTruthy();
  await user.press(screen.getByTestId('invite-list-retry'));
  await waitFor(() => expect(screen.queryByText(/Couldn't load your invite links/)).toBeNull());
});
