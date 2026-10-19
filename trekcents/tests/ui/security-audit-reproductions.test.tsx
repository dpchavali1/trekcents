// Permanent regression tests for security review S09 / S10 (originally diagnostic reproductions).
import { makeApp } from './testApp';
import React from 'react';
import { AppState, Text, TextInput } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as LocalAuthentication from 'expo-local-authentication';
import { Sheet } from '../../src/components/Sheet';
import { AppLockGate } from '../../src/security/AppLockGate';
import { ShareSnapshotSync } from '../../src/features/sharing/ShareSnapshotSync';
import type { ShareBridge } from '../../src/data/shareInbox';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  authenticateAsync: jest.fn(async () => ({ success: false })),
}));
const mockBridge = jest.fn<ShareBridge | null, []>();
jest.mock('../../src/data/shareBridge', () => ({ getShareBridge: () => mockBridge() }));

beforeEach(async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  mockBridge.mockReturnValue(null);
  (LocalAuthentication.authenticateAsync as jest.Mock).mockClear();
});

test('private native Modal is suppressed while the app lock cover is up', async () => {
  const h = await makeApp();
  const r = await render(<h.wrapper><AppLockGate><Sheet visible title="Private expense" onClose={() => undefined}><Text>Private receipt data</Text></Sheet></AppLockGate></h.wrapper>);
  await waitFor(() => expect(LocalAuthentication.authenticateAsync).toHaveBeenCalled());
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  const nodes: { type: string; props: Record<string, unknown>; children?: unknown[] }[] = [];
  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as (typeof nodes)[number];
    nodes.push(n);
    n.children?.forEach(collect);
  };
  collect(r.toJSON());
  const modal = nodes.find((n) => /Modal/.test(n.type));
  expect(modal === undefined || modal.props.visible === false).toBe(true);
  expect(screen.queryByText('Private receipt data')).toBeNull();
  h.db.kill();
});

test('share extension snapshot is not published (and is cleared) while app lock is enabled', async () => {
  const published: string[] = [];
  let cleared = 0;
  mockBridge.mockReturnValue({ publishSnapshot: async (j) => { published.push(j); }, clearSnapshot: async () => { cleared += 1; },
    clearAll: async () => undefined, listPending: async () => [], copyAttachment: async () => false, deletePending: async () => undefined,
    writeOwnerBinding: async () => undefined, clearOwnerBinding: async () => undefined });
  const h = await makeApp();
  await render(<h.wrapper><AppLockGate><ShareSnapshotSync /></AppLockGate></h.wrapper>);
  await waitFor(() => expect(cleared).toBeGreaterThan(0));
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  expect(published).toHaveLength(0);
  h.db.kill();
});

test('sheet form state survives a transient shield/unshield cycle and is hidden meanwhile', async () => {
  (LocalAuthentication.authenticateAsync as jest.Mock).mockResolvedValue({ success: true });
  let handler: ((s: string) => void) | undefined;
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, h: (s: string) => void) => { handler = h; return { remove: () => undefined }; }) as never);
  const Form = () => { const [v, setV] = React.useState(''); return <TextInput testID="amt" value={v} onChangeText={setV} />; };
  const h = await makeApp();
  await render(<h.wrapper><AppLockGate><Sheet visible title="Private expense" onClose={() => undefined}><Form /></Sheet></AppLockGate></h.wrapper>);
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  await fireEvent.changeText(screen.getByTestId('amt'), '42.50');
  await act(async () => { handler?.('inactive'); });
  expect(screen.getByTestId('lock-screen')).toBeTruthy();
  expect(screen.getByTestId('sheet-shield', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByTestId('amt')).toBeNull(); // inert: excluded from the accessible tree while shielded
  expect(screen.getByTestId('amt', { includeHiddenElements: true })).toBeTruthy(); // but still mounted
  await act(async () => { handler?.('active'); });
  await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull());
  expect(screen.queryByTestId('sheet-shield', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByTestId('amt').props.value).toBe('42.50');
  spy.mockRestore();
  h.db.kill();
});
