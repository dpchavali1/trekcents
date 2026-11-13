// App review 2026-11-12 batch 4: the group screen's chrome. Home's floating Add expense replaces the bottom bar, the
// shortcuts are dense chips (Requests selected only for a vote), freshness only when a refresh failed, no repeated
// people count, and an empty group offers Add the first expense + Invite people instead of empty sections.
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { writeDefaultCurrency } from '../../src/features/settings/defaultCurrency';
import type { RequestView } from '../../src/data/membershipActions';

beforeEach(async () => { await AsyncStorage.clear(); });

test('empty group with others: FAB, Add the first expense, no empty sections, no coach, no freshness or people line', async () => {
  const h = await makeApp();
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  const fab = await screen.findByTestId('open-entry', {}, { timeout: 5000 });
  expect(fab).toHaveAccessibleName('Add expense');
  expect(screen.getByTestId('empty-add-expense')).toBeOnTheScreen();
  expect(screen.queryByTestId('empty-invite')).not.toBeOnTheScreen(); // two people already
  for (const id of ['section-people', 'section-settle', 'section-categories', 'section-days']) {
    expect(screen.queryByTestId(id)).not.toBeOnTheScreen();
  }
  expect(screen.queryByTestId('coach-firstExpense')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('group-feed-freshness')).not.toBeOnTheScreen();
  expect(screen.queryByText(/Checking for balance updates|Balances updated/)).not.toBeOnTheScreen();
  expect(screen.queryByText(/2 people · INR/)).not.toBeOnTheScreen();
  expect(screen.queryByTestId('group-currency')).not.toBeOnTheScreen(); // INR is this phone's default

  await user.press(fab);
  expect(await screen.findByLabelText('Amount (INR)')).toBeOnTheScreen();
  expect(screen.queryByTestId('open-entry')).not.toBeOnTheScreen(); // hidden while the entry sheet is open
  h.db.kill();
});

test('a group with only you: the empty state also offers Invite people', async () => {
  const h = await makeApp();
  await h.app.repo.upsertServerParticipant('g1', {
    participantId: 'b', displayName: 'B', effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
    addedAt: 0, addedByUid: 'u1', isActive: false, revision: 2, updatedAt: 0, updatedByUid: 'u1',
  });
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('empty-invite', {}, { timeout: 5000 }));
  expect(await screen.findByTestId('invite-sheet')).toBeOnTheScreen();
  h.db.kill();
});

test('with expenses: sections show, shortcuts are chips, currency named only when not the default', async () => {
  const h = await makeApp();
  await writeDefaultCurrency('USD');
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByTestId('section-settle', {}, { timeout: 5000 })).toBeOnTheScreen();
  expect(screen.getByTestId('section-people')).toBeOnTheScreen();
  expect(screen.queryByTestId('empty-add-expense')).not.toBeOnTheScreen();
  const strip = screen.getByTestId('group-shortcuts');
  expect(within(strip).getByRole('button', { name: 'People (2)' })).toBeOnTheScreen();
  expect(within(strip).getByRole('button', { name: 'Invite' })).toBeOnTheScreen();
  expect(await screen.findByTestId('group-currency')).toHaveTextContent('INR');
  h.db.kill();
});

test('a failed refresh says so; a fine one says nothing', async () => {
  const h = await makeApp();
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  h.app.feedHealth.failed('g1');
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  expect(await screen.findByTestId('group-feed-freshness', {}, { timeout: 5000 })).toHaveTextContent('Could not refresh · showing saved balances');
  h.db.kill();
});

type Node = { props?: Record<string, unknown>; children?: unknown[] };
const drawsPath = (n: unknown, d: string): boolean =>
  !!n && typeof n === 'object' && ((n as Node).props?.d === d || ((n as Node).children ?? []).some((c) => drawsPath(c, d)));

test('Requests is a chip, selected only while it needs your vote', async () => {
  const vote: RequestView = {
    requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_DELETE', subjectId: 'e1', requestedBy: 'u2', status: 'pending',
    createdAt: 0, expiresAt: 1e15, resolvedAt: null, payload: {},
    votes: [{ uid: 'u2', vote: 'approve' }, { uid: 'u1', vote: null }],
  } as RequestView;
  const h = await makeApp({
    call: async (name) => {
      if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
      return name === 'v2ListRequests' ? { approvalRequired: true, requests: [vote] } : {};
    },
  });
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  const chip = await screen.findByTestId('group-requests', {}, { timeout: 5000 });
  await waitFor(() => expect(chip.props.accessibilityState).toMatchObject({ selected: true }));
  expect(within(screen.getByTestId('group-shortcuts')).getByRole('button', { name: 'Requests (1)' })).toBeOnTheScreen();
  // Selected here means "needs your vote", not "chosen": the flag stays instead of a check.
  expect(drawsPath(chip, 'M5 21V4')).toBe(true);
  expect(drawsPath(chip, 'M5 12.5l4.5 4.5L19 7')).toBe(false);
  h.db.kill();
});

test('Requests chip has its flag icon, like the other shortcuts, while it does not need your vote', async () => {
  const voted: RequestView = {
    requestId: 'r1', groupId: 'g1', kind: 'EXPENSE_DELETE', subjectId: 'e1', requestedBy: 'u2', status: 'pending',
    createdAt: 0, expiresAt: 1e15, resolvedAt: null, payload: {},
    votes: [{ uid: 'u2', vote: 'approve' }, { uid: 'u1', vote: 'approve' }, { uid: 'u3', vote: null }],
  } as RequestView;
  const h = await makeApp({
    call: async (name) => {
      if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
      return name === 'v2ListRequests' ? { approvalRequired: true, requests: [voted] } : {};
    },
  });
  await h.app.groups.dismissWhoAsk('u1', 'g1');
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  const chip = await screen.findByTestId('group-requests', {}, { timeout: 5000 });
  expect(chip.props.accessibilityState).toMatchObject({ selected: false });
  // The flag icon's mast path (src/components/Icon.tsx) is drawn inside the chip.
  expect(drawsPath(chip, 'M5 21V4')).toBe(true);
  h.db.kill();
});
