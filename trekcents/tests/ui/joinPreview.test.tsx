import { makeApp } from './testApp';
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { JoinSheet } from '../../src/features/groups/JoinSheet';
import { inviteLink } from '../../src/domain/joinInput';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const PREVIEW = { groupName: 'Goa Weekend', peopleCount: 4, invitedBy: 'Asha', role: 'editor', expiresAt: Date.UTC(2026, 10, 8), alreadyMember: false };
const fail = (code: string) => Object.assign(new Error(code), { details: { code } });

test('a link shows which group it is for, and joins only on confirm', async () => {
  const call = jest.fn(async (name: string) => (name === 'v2PreviewInvite' ? PREVIEW : { groupId: 'g9', role: 'editor' }));
  const h = await makeApp({ call }); const onJoined = jest.fn();
  const user = userEvent.setup();
  await render(<JoinSheet visible initialText={inviteLink(TOKEN)} onClose={() => undefined} onJoined={onJoined} />, { wrapper: h.wrapper });
  expect(await screen.findByText('Join “Goa Weekend”?')).toBeTruthy();
  expect(screen.getByText('People in the group: 4')).toBeTruthy();
  expect(screen.getByText('Invited by Asha.')).toBeTruthy();
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).toHaveBeenCalledWith('v2PreviewInvite', { token: TOKEN });
  await user.press(screen.getByTestId('join-confirm'));
  await waitFor(() => expect(onJoined).toHaveBeenCalledWith('g9'));
  expect(call).toHaveBeenLastCalledWith('v2RedeemInvite', { token: TOKEN });
  h.db.kill();
});

test('an invalid link is reported without joining', async () => {
  const call = jest.fn(async () => { throw fail('INVITE_INVALID'); });
  const h = await makeApp({ call });
  await render(<JoinSheet visible initialText={inviteLink(TOKEN)} onClose={() => undefined} onJoined={jest.fn()} />, { wrapper: h.wrapper });
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId('join-preview')).toBeNull();
  expect(call).not.toHaveBeenCalledWith('v2RedeemInvite', expect.anything());
  h.db.kill();
});

test('a server without previews still joins, but only on confirm', async () => {
  const call = jest.fn(async (name: string) => {
    if (name === 'v2PreviewInvite') throw fail('INVALID_ARGUMENT');
    return { groupId: 'g9', role: 'editor' };
  });
  const h = await makeApp({ call }); const onJoined = jest.fn();
  const user = userEvent.setup();
  await render(<JoinSheet visible initialText={inviteLink(TOKEN)} onClose={() => undefined} onJoined={onJoined} />, { wrapper: h.wrapper });
  expect(await screen.findByTestId('join-blind')).toBeTruthy();
  expect(call).not.toHaveBeenCalledWith('v2RedeemInvite', expect.anything());
  await user.press(screen.getByTestId('join-confirm'));
  await waitFor(() => expect(onJoined).toHaveBeenCalledWith('g9'));
  h.db.kill();
});

test('an unexpected preview failure is shown instead of spinning forever', async () => {
  const call = jest.fn(async () => { throw Object.assign(new Error('boom'), { code: 'functions/internal' }); });
  const h = await makeApp({ call });
  await render(<JoinSheet visible initialText={inviteLink(TOKEN)} onClose={() => undefined} onJoined={jest.fn()} />, { wrapper: h.wrapper });
  expect(await screen.findByText('Something went wrong. Please try again.')).toBeTruthy();
  expect(call).not.toHaveBeenCalledWith('v2RedeemInvite', expect.anything());
  h.db.kill();
});
