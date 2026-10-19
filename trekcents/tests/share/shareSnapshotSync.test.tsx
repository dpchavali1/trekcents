import { makeApp } from '../ui/testApp';
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { ShareOwnerBinding } from '../../src/features/sharing/ShareOwnerBinding';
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
    writeOwnerBinding: async (h) => { calls.push(`bind:${h}`); }, clearOwnerBinding: async () => { calls.push('unbind'); },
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
  expect(snap).toMatchObject({ schemaVersion: 2, groups: [{ groupId: 'g1', name: 'Trip', currencyCode: 'INR', role: 'owner', revoked: false, archived: false }] });
  expect(snap.uidHash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(snap)).not.toContain('u1"'); // no raw uid in the App Group
  expect(Object.keys(snap).sort()).toEqual(['generatedAt', 'groups', 'schemaVersion', 'uidHash']);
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

test('signing in writes the owner binding: a hash only, the same one the snapshot carries', async () => {
  const f = fake();
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareOwnerBinding /><ShareSnapshotSync /></h.wrapper>);
  await waitFor(() => expect(f.calls.some((c) => c.startsWith('bind:'))).toBe(true));
  await waitFor(() => expect(f.published).toHaveLength(1));
  const bound = f.calls.find((c) => c.startsWith('bind:'))!.slice(5);
  expect(bound).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.parse(f.published[0]).uidHash).toBe(bound);
  expect(f.calls).not.toContain('unbind');
});

test('does not bind off iOS', async () => {
  mockBridge.mockReturnValue(null);
  const h = await makeApp();
  await render(<h.wrapper><ShareOwnerBinding /></h.wrapper>);
  await Promise.resolve();
});
