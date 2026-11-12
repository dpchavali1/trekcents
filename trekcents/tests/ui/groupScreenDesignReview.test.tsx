import { makeApp } from './testApp';
// Design review 2026-11-11 (DR-4): the group screen's load states, and "Take over as owner" asking before it sends.
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

const lists = async (name: string) => {
  if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
  if (name === 'v2ListRequests') return { approvalRequired: false, requests: [] };
  return {};
};

test('a failed read says the group could not be opened, never shows the raw error, and offers Try again and Back', async () => {
  const h = await makeApp({ call: lists });
  let fail = true;
  const real = h.app.groups.groupDetail.bind(h.app.groups);
  h.app.groups.groupDetail = async (...args: Parameters<typeof real>) => {
    if (fail) throw new Error('SQLITE_IOERR: disk I/O error at /data/secret.db');
    return real(...args);
  };
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByText("Couldn't open this group")).toBeOnTheScreen();
  expect(screen.queryByText(/SQLITE_IOERR/)).toBeNull();
  expect(screen.queryByText('This group isn’t on this phone')).toBeNull();
  expect(screen.getByTestId('back')).toBeOnTheScreen();
  fail = false;
  await user.press(screen.getByTestId('group-error-retry'));
  expect(await screen.findByTestId('group')).toBeOnTheScreen();
});

test('a group this phone does not have says so, with Back', async () => {
  const h = await makeApp({ call: lists });
  await render(<GroupScreen groupId="missing" />, { wrapper: h.wrapper });
  expect(await screen.findByText('This group isn’t on this phone')).toBeOnTheScreen();
  expect(screen.getByTestId('back')).toBeOnTheScreen();
  expect(screen.queryByTestId('group-error-retry')).toBeNull();
});

test('"Take over as owner" sends nothing until the second, explicit confirmation', async () => {
  const calls: string[] = [];
  const h = await makeApp({ role: 'editor', call: async (name) => { calls.push(name); return lists(name); } });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  await user.press(await screen.findByTestId('group-more'));
  expect(screen.getByText('Money and reports')).toBeOnTheScreen();
  expect(screen.getByText('Ownership and leaving')).toBeOnTheScreen();
  await user.press(screen.getByTestId('claim-owner'));
  expect(calls).not.toContain('v2ClaimOwnership');
  await user.press(screen.getByTestId('claim-owner-cancel'));
  expect(screen.queryByTestId('claim-owner-confirm')).toBeNull();
  await user.press(screen.getByTestId('claim-owner'));
  await user.press(screen.getByTestId('claim-owner-confirm'));
  await waitFor(() => expect(calls.filter((c) => c === 'v2ClaimOwnership')).toHaveLength(1));
});
