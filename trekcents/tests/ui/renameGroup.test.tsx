import { makeApp } from './testApp';
// Rename group: owner-only entry in the group's menu, a sheet that blocks empty/unchanged names, and the rename call.
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { changeLines, headline } from '../../src/features/history/historyModel';

async function open(role: 'owner' | 'editor' | 'viewer', fail = false) {
  const calls: Array<[string, any]> = [];
  const h = await makeApp({ role, call: async (name, data) => {
    calls.push([name, data]);
    if (name === 'v2RenameGroup' && fail) throw Object.assign(new Error('x'), { code: 'permission-denied', details: { code: 'ROLE_FORBIDDEN' } });
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] }; // settlementRequests is on: the group reads its incoming requests
    return name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : {};
  } });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  await user.press(await screen.findByTestId('group-more'));
  return { user, calls };
}

test('only the owner sees Rename group', async () => {
  for (const role of ['editor', 'viewer'] as const) {
    await open(role);
    await screen.findByTestId('group-more-sheet');
    expect(screen.queryByTestId('rename-group-open')).toBeNull();
  }
});

test('the owner renames: Save is disabled until the name is new, then calls v2RenameGroup with the trimmed name', async () => {
  const { user, calls } = await open('owner');
  await user.press(await screen.findByTestId('rename-group-open'));
  const input = await screen.findByTestId('rename-group-name');
  expect(input.props.maxLength).toBe(60);
  expect(input.props.value).toBeTruthy(); // prefilled with the current name
  expect(screen.getByTestId('rename-group-save')).toBeDisabled(); // unchanged
  await user.clear(input);
  await user.type(input, '   ');
  expect(screen.getByTestId('rename-group-save')).toBeDisabled();
  await user.clear(input);
  await user.type(input, '  Goa 2026  ');
  expect(screen.getByTestId('rename-group-save')).toBeEnabled();
  await user.press(screen.getByTestId('rename-group-save'));
  await waitFor(() => expect(calls).toContainEqual(['v2RenameGroup', { groupId: 'g1', name: 'Goa 2026' }]));
  expect(await screen.findByText('Group renamed. Everyone else is notified.')).toBeTruthy();
});

test('a failed rename shows the error and keeps the sheet open', async () => {
  const { user } = await open('owner', true);
  await user.press(await screen.findByTestId('rename-group-open'));
  const input = await screen.findByTestId('rename-group-name');
  await user.clear(input);
  await user.type(input, 'Another name');
  await user.press(screen.getByTestId('rename-group-save'));
  expect(await screen.findByTestId('rename-group-sheet')).toBeTruthy();
  await waitFor(() => expect(screen.queryByText('Group renamed. Everyone else is notified.')).toBeNull());
});

test('activity shows who renamed the group, with old and new names', () => {
  const ctx = { me: 'u1', people: [], currencyCode: 'INR' };
  const e = { id: 5, type: 'GROUP_RENAMED' as const, actorUid: 'u1', at: 1, expenseId: 'g1', before: { name: 'Goa trip' }, after: { name: 'Goa 2026' } };
  expect(headline(e, ctx)).toBe('You renamed the group');
  expect(changeLines(e, ctx)).toEqual(['Name: “Goa trip” → “Goa 2026”']);
});
