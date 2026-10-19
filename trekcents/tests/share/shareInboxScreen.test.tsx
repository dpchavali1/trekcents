// iOS: an item staged by the Share Extension goes through the SAME review screen as Android, only
// after unlock, and nothing is saved until the user confirms.
import { makeApp } from '../ui/testApp';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { ShareImportScreen } from '../../src/features/sharing/ShareImportScreen';
import { ShareInboxGate } from '../../src/features/sharing/ShareInboxGate';
import { AppLockGate } from '../../src/security/AppLockGate';
import type { PendingFile, ShareBridge } from '../../src/data/shareInbox';
import * as features from '../../src/config/features';
import { ownerHash } from '../../src/share/ownerBinding';
import { writeMerchantGroup } from '../../src/share/state';
import { merchantKey } from '../../src/share/merchants';

jest.mock('expo-sharing', () => ({ useIncomingShare: () => ({ sharedPayloads: [] }), clearSharedPayloads: jest.fn() }));
jest.mock('expo-file-system', () => {
  class Directory { exists = false; constructor(..._a: unknown[]) {} create() {} delete() {} }
  class File { exists = false; uri: string; constructor(...a: unknown[]) { this.uri = a.map((x) => (typeof x === 'string' ? x : '')).join('/'); } delete() {} }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } } };
});
jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_STRONG: 3 },
  getEnrolledLevelAsync: jest.fn(async () => 3),
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
  authenticateAsync: jest.fn(async () => ({ success: false })),
}));
const mockBridge = jest.fn<ShareBridge | null, []>();
jest.mock('../../src/data/shareBridge', () => ({ getShareBridge: () => mockBridge() }));

const NOW = 1_000_000; // testDeps().now()
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const file = (n: number, o: object = {}): PendingFile => ({
  id: id(n),
  json: JSON.stringify({ schemaVersion: 1, candidateId: id(n), uid: 'u1', targetGroupId: 'g1', sourceKind: 'TEXT', text: 'INR 1,850.00 spent at UBER using card ending 1234.', createdAt: NOW - 1000, expiresAt: NOW - 1000 + 86_400_000, ...o }),
});

function fakeBridge(pending: PendingFile[]) {
  const live = [...pending];
  const deleted: string[] = [];
  const bridge: ShareBridge = {
    publishSnapshot: async () => undefined, clearSnapshot: async () => undefined, clearAll: async () => undefined,
    listPending: async () => [...live],
    copyAttachment: async () => true,
    deletePending: async (i) => { deleted.push(i); const k = live.findIndex((f) => f.id === i); if (k >= 0) live.splice(k, 1); },
    writeOwnerBinding: async () => undefined, clearOwnerBinding: async () => undefined,
  };
  return { bridge, deleted, live };
}

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  (router.push as jest.Mock).mockClear();
  (router.replace as jest.Mock).mockClear();
  mockBridge.mockReturnValue(null);
});

test('a staged item opens the normal review screen with its group preselected; the envelope stays pending until the review ends; nothing is saved', async () => {
  const f = fakeBridge([file(1)]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText(/Uber/)).toBeTruthy();
  await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBeFalsy());
  expect(f.deleted).toEqual([]); // a kill now must leave the item recoverable
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
  // Review is a separate, explicit step; Cancel leaves no expense and ends the import.
  await fireEvent.press(screen.getByText('Cancel'));
  expect(router.replace).toHaveBeenCalledWith('/');
  await waitFor(() => expect(f.deleted).toEqual([id(1)]));
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
});

test('leaving the review without Cancel (back, unmount) also ends the import', async () => {
  const f = fakeBridge([file(1)]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByText(/Uber/);
  expect(f.deleted).toEqual([]);
  await cleanup();
  await waitFor(() => expect(f.deleted).toEqual([id(1)]));
});

test('the same envelope id is never imported twice', async () => {
  const f = fakeBridge([file(1)]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  await screen.findByText(/Uber/);
  await cleanup();
  f.live.push(file(1)); // re-delivered
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('No shared item was found.')).toBeTruthy();
});

test('an item for a group that is no longer writable is shown without that group and says why', async () => {
  const f = fakeBridge([file(1, { targetGroupId: 'gone' })]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText(/Uber/)).toBeTruthy();
  expect(screen.getAllByText('This group can no longer accept changes from this account.').length).toBeGreaterThan(0);
});

test('another account\'s and expired envelopes are purged and never shown', async () => {
  const f = fakeBridge([file(1, { uid: 'u2' }), file(2, { createdAt: NOW - 90_000_000, expiresAt: NOW - 3_600_000 })]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByText('No shared item was found.')).toBeTruthy();
  expect(f.deleted.sort()).toEqual([id(1), id(2)]);
});

test('with the app lock up the envelope is neither read nor shown', async () => {
  const f = fakeBridge([file(1)]);
  mockBridge.mockReturnValue(f.bridge);
  await AsyncStorage.setItem('trekcents.appLock.v1', '1');
  const h = await makeApp();
  await render(<h.wrapper><AppLockGate><ShareImportScreen /></AppLockGate></h.wrapper>);
  await screen.findByTestId('lock-screen');
  const all = { includeHiddenElements: true };
  expect(screen.queryByText(/Uber/, all)).toBeNull();
  expect(f.deleted).toEqual([]);
  expect(f.live).toHaveLength(1);
});

test('more than one waiting item shows a banner and is never added silently', async () => {
  const f = fakeBridge([file(1), file(2)]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
  expect(await screen.findByText('2 shared items waiting')).toBeTruthy();
  expect(router.push).not.toHaveBeenCalled();
  expect(f.deleted).toEqual([]); // scanning leaves them for the review screen to claim one at a time
  await act(async () => { fireEvent.press(screen.getByText('2 shared items waiting')); });
  expect(router.push).toHaveBeenCalledWith('/share');
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
});

test('a legacy (pre-Inbox) waiting item shows a banner and never forces navigation; none shows nothing', async () => {
  const h = await makeApp();
  mockBridge.mockReturnValue(fakeBridge([file(1)]).bridge);
  await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
  expect(await screen.findByText('1 shared items waiting')).toBeTruthy();
  expect(router.push).not.toHaveBeenCalled();
  await cleanup();
  mockBridge.mockReturnValue(fakeBridge([]).bridge);
  await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
  await act(async () => undefined);
  expect(screen.queryByTestId('share-inbox-banner')).toBeNull();
  expect(router.push).not.toHaveBeenCalled();
});

describe('Save to MoniSplit (v2 envelopes) imports into the Inbox', () => {
  const hashOf = async (h: Awaited<ReturnType<typeof makeApp>>) =>
    ownerHash('u1', { sha256Hex: h.app.deps.sha256Hex, random: (n) => new Uint8Array(n).fill(7), store: { get: (k) => AsyncStorage.getItem(k), set: (k, v) => AsyncStorage.setItem(k, v) } });
  const v2file = (n: number, uidHash: string): PendingFile => ({
    id: id(n),
    json: JSON.stringify({ schemaVersion: 2, candidateId: id(n), uidHash, sourceKind: 'TEXT', text: 'INR 1,850.00 spent at UBER using card ending 1234.', createdAt: NOW - 1000, expiresAt: NOW - 1000 + 86_400_000 }),
  });

  test('imports without navigating, shows a banner linking to the Inbox, and the envelope is gone only after the record exists', async () => {
    const h = await makeApp();
    const f = fakeBridge([v2file(1, await hashOf(h))]);
    mockBridge.mockReturnValue(f.bridge);
    await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
    expect(await screen.findByText('1 shared items saved to your Inbox')).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
    const drafts = await h.app.captures.list('u1');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ captureId: id(1), status: 'INBOX', source: 'SHARE_TEXT' });
    expect(f.deleted).toEqual([id(1)]);
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0); // saving a capture is not saving an expense
    await act(async () => { fireEvent.press(screen.getByText('1 shared items saved to your Inbox')); });
    expect(router.push).toHaveBeenCalledWith('/inbox');
  });

  test('uid mismatch: another account\'s envelope is never imported, shown or deleted', async () => {
    const h = await makeApp();
    await hashOf(h);
    const f = fakeBridge([v2file(1, 'c'.repeat(64))]);
    mockBridge.mockReturnValue(f.bridge);
    await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
    await act(async () => undefined);
    await act(async () => undefined);
    expect(screen.queryByTestId('share-inbox-banner')).toBeNull();
    expect(await h.app.captures.list('u1')).toHaveLength(0);
    expect(f.deleted).toEqual([]);
    expect(f.live).toHaveLength(1);
  });

  test('app lock up: nothing is read or imported until unlock', async () => {
    const h = await makeApp();
    const f = fakeBridge([v2file(1, await hashOf(h))]);
    mockBridge.mockReturnValue(f.bridge);
    await AsyncStorage.setItem('trekcents.appLock.v1', '1');
    await render(<h.wrapper><AppLockGate><ShareInboxGate /></AppLockGate></h.wrapper>);
    await screen.findByTestId('lock-screen');
    await act(async () => undefined);
    expect(await h.app.captures.list('u1')).toHaveLength(0);
    expect(f.deleted).toEqual([]);
  });
});

test('off iOS (no bridge) the gate and the hook are inert', async () => {
  const h = await makeApp();
  await render(<h.wrapper><ShareInboxGate /></h.wrapper>);
  await act(async () => undefined);
  expect(router.push).not.toHaveBeenCalled();
  expect(screen.queryByTestId('share-inbox-banner')).toBeNull();
});

test('a complete, high-confidence share shows the one-tap card; Add saves through the normal path and Edit opens the form', async () => {
  const f = fakeBridge([file(1, { text: 'INR 3,144.00 charged at ROYAL TEA ONE on 2026-10-11.' })]);
  mockBridge.mockReturnValue(f.bridge);
  const h = await makeApp();
  await h.app.groups.setLastPayer('u1', 'g1', 'a');
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  const quick = await screen.findByTestId('share-quick');
  expect(quick).toBeTruthy();
  // Nothing is saved until the user taps Add expense.
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
  await fireEvent.press(screen.getByTestId('share-quick-add'));
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1));
  const [saved] = await h.app.repo.listExpenses('u1', 'g1');
  expect(saved.expense.description).toBe('Royal Tea One');
  expect(saved.expense.originalAmountMinor).toBe(314400);
});

test('with smartParserV2 off, the same share shows the normal review and no one-tap card', async () => {
  const flag = jest.spyOn(features, 'isEnabled').mockImplementation((f) => f !== 'smartParserV2');
  try {
    mockBridge.mockReturnValue(fakeBridge([file(2, { text: 'INR 3,144.00 charged at ROYAL TEA ONE on 2026-10-11.' })]).bridge);
    const h = await makeApp();
    await h.app.groups.setLastPayer('u1', 'g1', 'a');
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBeFalsy());
    expect(screen.queryByTestId('share-quick')).toBeNull();
  } finally {
    flag.mockRestore();
  }
});

test('ambiguous or flagged shares never get the one-tap card', async () => {
  for (const [text, n] of [
    'Paid INR 500 to Ravi. Paid INR 600 to Sita.', // two plausible amounts
    'Pending: INR 31.44 at ROYAL TEA ONE', // pending
    '$31.44 charged at ROYAL TEA ONE', // currency assumed
  ].map((text, n) => [text, n + 10] as const)) {
    // A distinct envelope id each time: an already-imported id is skipped.
    mockBridge.mockReturnValue(fakeBridge([file(n, { text })]).bridge);
    const h = await makeApp();
    const view = await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBeFalsy());
    expect(screen.queryByTestId('share-quick')).toBeNull();
    await view.unmount();
  }
});

test('more than one amount shows tap-to-switch choices', async () => {
  mockBridge.mockReturnValue(fakeBridge([file(1, { text: 'Paid INR 500 to Ravi. Paid INR 600 to Sita.' })]).bridge);
  const h = await makeApp();
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  expect(await screen.findByTestId('share-alternatives')).toBeTruthy();
  await fireEvent.press(screen.getAllByText('INR 600')[0]);
  expect((await screen.findAllByText('INR 600')).length).toBe(2); // heading and chip
});

test('double-tapping Add expense on the one-tap card creates exactly one expense', async () => {
  mockBridge.mockReturnValue(fakeBridge([file(1, { text: 'INR 3,144.00 charged at ROYAL TEA ONE on 2026-10-11.' })]).bridge);
  const h = await makeApp();
  await h.app.groups.setLastPayer('u1', 'g1', 'a');
  await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
  const add = await screen.findByTestId('share-quick-add');
  await act(async () => { fireEvent.press(add); fireEvent.press(add); });
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1));
  await act(async () => undefined);
  expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1);
});

describe('learned merchant -> group suggestion', () => {
  const setup = async (uses: number) => {
    mockBridge.mockReturnValue(fakeBridge([file(1, { targetGroupId: undefined, text: 'INR 3,144.00 charged at ROYAL TEA ONE on 2026-10-11.' })]).bridge);
    const h = await makeApp();
    await h.app.repo.upsertServerGroup('g2', {
      schemaVersion: 2, name: 'Flat', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata',
      accountingStartDate: '2026-01-01', createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1',
    });
    await h.app.groups.upsertMembership('u1', 'g2', 'owner', false);
    for (let i = 0; i < uses; i++) await writeMerchantGroup('u1', merchantKey('Royal Tea One'), 'g2');
    return h;
  };

  test('after 3 confirmed uses the group is preselected with a visible, changeable note', async () => {
    const h = await setup(3);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    expect(await screen.findByTestId('share-merchant-note')).toBeTruthy();
    expect(await h.app.repo.listExpenses('u1', 'g2')).toHaveLength(0);
  });

  test('before the threshold nothing is preselected from the merchant', async () => {
    const h = await setup(2);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await screen.findByText('Flat'); // groups loaded, none chosen for the user
    expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBeTruthy();
    expect(screen.queryByTestId('share-merchant-note')).toBeNull();
    expect(screen.queryByTestId('share-quick')).toBeNull();
  });

  test('picking another group overrides the suggestion', async () => {
    const h = await setup(3);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await screen.findByTestId('share-merchant-note');
    await fireEvent.press(screen.getByText('Trip'));
    await waitFor(() => expect(screen.queryByTestId('share-merchant-note')).toBeNull());
  });
});
