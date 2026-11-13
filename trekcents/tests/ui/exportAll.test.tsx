// Settings > Data and sync > Export all my data: one CSV with every group on this phone (archived too), built from the
// same per-group sections as the group's own CSV export.
import { makeApp, type Harness } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';
import { shareAllCsv } from '../../src/features/sharing/shareFile';
import { expenseInput, START } from '../data/harness';
import type { GroupDoc, ParticipantDoc } from '../../src/domain/schema';

jest.mock('expo-keep-awake', () => ({ useKeepAwake: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../src/features/sharing/shareFile', () => ({ shareAllCsv: jest.fn(async () => undefined), shareCsv: jest.fn(), clearCsvExports: jest.fn() }));

const share = shareAllCsv as jest.Mock;
beforeEach(() => share.mockReset().mockResolvedValue(undefined));

async function addGroup(h: Harness, groupId: string, name: string) {
  const group: GroupDoc = {
    schemaVersion: 2, name, groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: START, createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1',
  };
  await h.app.repo.upsertServerGroup(groupId, group);
  for (const id of ['a', 'b']) {
    const p: ParticipantDoc = { participantId: id, displayName: id.toUpperCase(), effectiveFromDate: START, joiningPolicy: 'RETROACTIVE',
      addedAt: 0, addedByUid: 'u1', isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1' };
    await h.app.repo.upsertServerParticipant(groupId, p);
  }
  await h.app.groups.upsertMembership('u1', groupId, 'owner', false);
}

async function openData(h: Harness) {
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={jest.fn()} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Data and sync' }));
  return user;
}

test('exports every group, archived ones too, in one CSV and lists a group that could not be read', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1');
  await addGroup(h, 'g2', 'Flat');
  await h.app.repo.addExpense('u1', expenseInput('e2', 2500, { groupId: 'g2', description: 'Rent' }), 'op2');
  await h.app.groups.setArchived('u1', 'g2', true);
  await addGroup(h, 'g3', 'Broken');
  const real = h.app.repo.listExpenses.bind(h.app.repo);
  jest.spyOn(h.app.repo, 'listExpenses').mockImplementation(async (uid, groupId) => {
    if (groupId === 'g3') throw new Error('corrupt');
    return real(uid, groupId);
  });
  const user = await openData(h);
  const row = await screen.findByRole('button', { name: 'Export all my data' });
  await user.press(row);
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  const csv = share.mock.calls[0][0] as string;
  expect(csv.startsWith('﻿')).toBe(true);
  expect(csv.match(/﻿/g)).toHaveLength(1); // one file, one byte-order mark
  expect(csv).toContain('"Group ID","g1"');
  expect(csv).toContain('"Group ID","g2"');
  expect(csv).not.toContain('"Group ID","g3"');
  expect(csv).toMatch(/^"Trip","INR","e1"/m);
  expect(csv).toMatch(/^"Flat","INR","e2"/m);
  expect(screen.getByText("Left out because they couldn't be read: Broken")).toBeOnTheScreen();
  h.db.kill();
});

test('a failed share says so and leaves the data as it was', async () => {
  const h = await makeApp();
  share.mockRejectedValueOnce(new Error('File sharing is unavailable on this device.'));
  const user = await openData(h);
  await user.press(await screen.findByRole('button', { name: 'Export all my data' }));
  expect(await screen.findByText('Could not share. Your data is unchanged. Try again.')).toBeOnTheScreen();
  h.db.kill();
});

test('with no groups on this phone the row says why and cannot be pressed', async () => {
  const h = await makeApp();
  await h.app.groups.removeFromPhone('u1', 'g1');
  await openData(h);
  expect(await screen.findByText('No groups on this phone yet, so there is nothing to export.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Export all my data' })).toBeNull();
  await userEvent.setup().press(screen.getByTestId('export-all'));
  expect(share).not.toHaveBeenCalled();
  h.db.kill();
});
