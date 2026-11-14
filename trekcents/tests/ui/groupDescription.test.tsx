// docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md D2: what the group is for, set at create, shown under the name, owner edits.
import { makeApp } from './testApp';
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { JoinSheet } from '../../src/features/groups/JoinSheet';
import { createGroupRequest, newCreateGroupDraft } from '../../src/data/groupActions';
import { LOCAL_UID } from '../../src/data/sample';
import { inviteLink } from '../../src/domain/joinInput';
import resources from '../../src/i18n/resources.json';

const lists = (name: string) =>
  name === 'v2ListSettlementRequests' ? { incoming: [], sent: [] } : name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : {};

async function describeGroup(h: Awaited<ReturnType<typeof makeApp>>, description: string) {
  const g = (await h.app.groups.groupDetail('u1', 'g1'))!.group;
  await h.app.repo.upsertServerGroup('g1', { ...g, description, revision: g.revision + 1 });
}

test('create sends the cleaned-up description, and blocks one that is too long', async () => {
  const calls: Array<[string, any]> = [];
  const h = await makeApp({ call: async (name, data) => { calls.push([name, data]); throw Object.assign(new Error('x'), { code: 'unavailable' }); } });
  const user = userEvent.setup();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={jest.fn()} />, { wrapper: h.wrapper });
  await user.type(screen.getByTestId('group-name'), 'Flat');
  await user.type(screen.getByTestId('person-0'), 'Asha');
  await user.type(screen.getByTestId('group-description'), 'a\nb\nc\nd');
  await user.press(screen.getByTestId('create-group-submit'));
  expect(await screen.findByText('Keep it to 3 short lines, at most 200 characters.')).toBeTruthy();
  expect(calls.filter(([n]) => n === 'v2CreateGroup')).toHaveLength(0);
  await user.clear(screen.getByTestId('group-description'));
  await user.type(screen.getByTestId('group-description'), '  Rent and bills  ');
  await user.press(screen.getByTestId('create-group-submit'));
  await waitFor(() => expect(calls.some(([n]) => n === 'v2CreateGroup')).toBe(true));
  expect(calls.find(([n]) => n === 'v2CreateGroup')![1].description).toBe('Rent and bills');
});

test('a blank description is not sent at all', () => {
  const draft = newCreateGroupDraft({ uuid: () => 'id' } as any, 1);
  const req = createGroupRequest(draft, { name: 'Flat', currencyCode: 'INR', names: ['A'], timeZone: 'Asia/Kolkata', description: ' \n ' }, new Date());
  expect('description' in req).toBe(false);
});

test('the group screen shows it under the name; the owner edits it with v2SetGroupDescription', async () => {
  const calls: Array<[string, any]> = [];
  const h = await makeApp({ call: async (name, data) => { calls.push([name, data]); return lists(name); } });
  await describeGroup(h, 'Goa, Dec 12–16');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect((await screen.findByTestId('group-description'))).toHaveTextContent('Goa, Dec 12–16');
  await user.press(await screen.findByTestId('group-more'));
  await user.press(await screen.findByText('Edit description'));
  const input = await screen.findByTestId('edit-description-text');
  expect(input.props.value).toBe('Goa, Dec 12–16');
  expect(screen.getByTestId('edit-description-save')).toBeDisabled(); // unchanged
  await user.clear(input);
  expect(screen.getByTestId('edit-description-save')).toBeEnabled(); // empty clears it
  await user.type(input, 'Goa, Dec 12–17');
  await user.press(screen.getByTestId('edit-description-save'));
  await waitFor(() => expect(calls.some(([n]) => n === 'v2SetGroupDescription')).toBe(true));
  expect(calls.find(([n]) => n === 'v2SetGroupDescription')![1]).toEqual({ groupId: 'g1', description: 'Goa, Dec 12–17' });
  expect(await screen.findByText('Description saved. Everyone in the group sees it.')).toBeTruthy();
});

test('only the owner can add a description', async () => {
  const h = await makeApp({ role: 'editor', call: async (name) => lists(name) });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('group-more'));
  await screen.findByTestId('group-more-sheet');
  expect(screen.queryByTestId('edit-description-open')).toBeNull();
});

test('a phone-only group keeps its description on the phone, at create and on edit', async () => {
  const h = await makeApp(); // no cloud
  const draft = newCreateGroupDraft(h.app.deps, 1);
  const req = createGroupRequest(draft, { name: 'Flat', currencyCode: 'INR', names: ['A'], timeZone: 'Asia/Kolkata', description: 'Rent' }, new Date());
  expect((await h.app.actions.createGroup(req)).ok).toBe(true);
  expect((await h.app.groups.groupDetail(LOCAL_UID, req.groupId))!.group.description).toBe('Rent');
  expect((await h.app.actions.setGroupDescription(req.groupId, 'Rent and bills')).ok).toBe(true);
  expect((await h.app.groups.groupDetail(LOCAL_UID, req.groupId))!.group.description).toBe('Rent and bills');
  expect((await h.app.groups.homeCards(LOCAL_UID)).find((c) => c.groupId === req.groupId)?.description).toBe('Rent and bills');
  expect((await h.app.actions.setGroupDescription(req.groupId, '')).ok).toBe(true);
  expect('description' in (await h.app.groups.groupDetail(LOCAL_UID, req.groupId))!.group).toBe(false);
});

test('the invite preview shows what the group is for', async () => {
  const preview = { groupName: 'Goa Weekend', peopleCount: 4, invitedBy: 'Asha', role: 'editor', expiresAt: Date.UTC(2026, 10, 8), alreadyMember: false, description: 'Beach trip, Dec 12–16' };
  const h = await makeApp({ call: async () => preview });
  await render(<JoinSheet visible initialText={inviteLink('AbCdEfGhIjKlMnOpQrStUv')} onClose={() => undefined} onJoined={jest.fn()} />, { wrapper: h.wrapper });
  expect(await screen.findByTestId('join-description')).toHaveTextContent('Beach trip, Dec 12–16');
  h.db.kill();
});

test('every new description string has Hindi and Telugu', () => {
  const table = resources as Record<string, { hi?: string; te?: string }>;
  for (const key of ['What is this group for? (optional)', 'What is this group for?', 'Edit description', 'Add a description', 'Description saved.',
    'Description removed.', 'Keep it to {0} short lines, at most {1} characters.', '{0} changed what the group is for', 'Now: “{0}”']) {
    expect([key, Boolean(table[key]?.hi), Boolean(table[key]?.te)]).toEqual([key, true, true]);
  }
});
