// Review 11-07 #3: two people with the same name stay distinguishable wherever money is assigned to them.
import { makeApp } from './testApp';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { participantLabels } from '../../src/domain/participantLabels';
import type { ParticipantDoc } from '../../src/domain/schema';
import { shareCsv } from '../../src/features/sharing/shareFile';

jest.mock('../../src/features/sharing/shareFile', () => ({ shareCsv: jest.fn(async () => undefined) }));

const twin: ParticipantDoc = {
  participantId: 'b', displayName: 'A', effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
  addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1',
};

test('payer and split controls label two people called A differently', async () => {
  const h = await makeApp({ role: 'owner', call: async (name) => (name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : name === 'v2ListSettlementRequests' ? { incoming: [], sent: [] } : {}) });
  await h.app.repo.upsertServerParticipant('g1', twin);
  const labels = participantLabels([{ participantId: 'a', displayName: 'A' }, twin]);
  expect(labels.get('a')).not.toBe(labels.get('b'));
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  expect(within(screen.getByTestId('entry-payer-a')).getByText(labels.get('a')!)).toBeOnTheScreen();
  expect(within(screen.getByTestId('entry-payer-b')).getByText(labels.get('b')!)).toBeOnTheScreen();
  await user.press(screen.getByTestId('entry-split'));
  expect(screen.getAllByText(labels.get('a')!).length).toBeGreaterThan(1);
  expect(screen.getAllByText(labels.get('b')!).length).toBeGreaterThan(1);
  h.db.kill();
});

test('a CSV export with two people called A keeps the raw name in Name and the label beside it', async () => {
  const h = await makeApp({ role: 'owner', call: async (name) => (name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : name === 'v2ListSettlementRequests' ? { incoming: [], sent: [] } : {}) });
  await h.app.repo.upsertServerParticipant('g1', twin);
  const labels = participantLabels([{ participantId: 'a', displayName: 'A' }, twin]);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  await user.press(screen.getByTestId('group-more'));
  await user.press(screen.getByTestId('export-open'));
  await user.press(screen.getByTestId('download-csv'));
  const rows = ((shareCsv as jest.Mock).mock.calls[0][0] as string).split('\r\n');
  expect(rows).toContainEqual(expect.stringMatching(new RegExp(`^"a","A","${labels.get('a')}"`)));
  expect(rows).toContainEqual(expect.stringMatching(new RegExp(`^"b","A","${labels.get('b')}"`)));
  h.db.kill();
});
