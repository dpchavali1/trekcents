import { makeApp } from '../ui/testApp';
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { ShareSnapshotSync } from '../../src/features/sharing/ShareSnapshotSync';
import type { ShareBridge } from '../../src/data/shareInbox';

const mockBridge = jest.fn<ShareBridge | null, []>();
jest.mock('../../src/data/shareBridge', () => ({ getShareBridge: () => mockBridge() }));

function fake() {
  const published: string[] = [];
  const calls: string[] = [];
  const bridge: ShareBridge = {
    publishSnapshot: async (j) => { published.push(j); },
    clearSnapshot: async () => { calls.push('clearSnapshot'); },
    clearAll: async () => { calls.push('clearAll'); },
    listPending: async () => [], copyAttachment: async () => false, deletePending: async () => undefined,
  };
  return { bridge, published, calls };
}

test('publishes only picker metadata for writable groups', async () => {
  const f = fake();
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareSnapshotSync /></h.wrapper>);
  await waitFor(() => expect(f.published).toHaveLength(1));
  const snap = JSON.parse(f.published[0]);
  expect(snap).toMatchObject({ schemaVersion: 1, uid: 'u1', groups: [{ groupId: 'g1', name: 'Trip', currencyCode: 'INR', role: 'owner', revoked: false, archived: false }] });
  expect(Object.keys(snap).sort()).toEqual(['generatedAt', 'groups', 'schemaVersion', 'uid']);
});

test('a view-only account publishes nothing and any old snapshot is cleared', async () => {
  const f = fake();
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp({ role: 'viewer' });
  await render(<h.wrapper><ShareSnapshotSync /></h.wrapper>);
  await waitFor(() => expect(f.calls).toContain('clearSnapshot'));
  expect(f.published).toEqual([]);
});

test('does nothing without the native bridge (Android, web, Expo Go)', async () => {
  mockBridge.mockReturnValue(null);
  const h = await makeApp();
  const spy = jest.spyOn(h.app.groups, 'shareGroups');
  await render(<h.wrapper><ShareSnapshotSync /></h.wrapper>);
  expect(spy).not.toHaveBeenCalled();
});
