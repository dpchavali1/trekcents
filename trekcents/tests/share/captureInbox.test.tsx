import { makeApp } from '../ui/testApp';
import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { ShareImportScreen } from '../../src/features/sharing/ShareImportScreen';
import { InboxScreen } from '../../src/features/inbox/InboxScreen';
import { InboxReviewScreen } from '../../src/features/inbox/InboxReviewScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { CAPTURE_MAX_DRAFTS } from '../../src/data/captureDrafts';
import { expenseInput } from '../data/harness';

const mockPayloads = jest.fn();
const mockRecognize = jest.fn();
jest.mock('expo-sharing', () => ({
  useIncomingShare: () => ({ sharedPayloads: mockPayloads() }),
  clearSharedPayloads: jest.fn(),
}));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
    size = 1000;
    open() {
      return { readBytesSync: () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), close() {} };
    }
  },
  Paths: { cache: { uri: 'file:///cache/' }, document: { uri: 'file:///doc/' } },
}));
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: jest.fn(async () => ({ uri: 'file:///cache/ocr-copy.jpg', tiles: async () => [], cleanup: () => undefined })),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: { recognizeLines: (uri: string) => mockRecognize(uri) },
}));

const SMS = 'INR 1,850.00 spent at UBER using card ending 1234.';
const SHOT = 'file:///cache/shot.png';
const CITI = ['Citi Double Cash Card - 4197', '$31.44', 'Royal Tea One', 'Pending', 'Purchased on Oct 11, 2026 08:00 PM ET'];

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.replaceProperty(Platform, 'OS', 'android');
  await AsyncStorage.clear();
  mockRecognize.mockReset();
  mockRecognize.mockResolvedValue(CITI);
  (router.replace as jest.Mock).mockClear();
  (router.push as jest.Mock).mockClear();
  mockPayloads.mockReturnValue([{ value: SMS, shareType: 'text', mimeType: 'text/plain' }]);
});

describe('Android: Save for later', () => {
  test('text share: saved without choosing a group, no expense created, confirmation offers the Inbox', async () => {
    const h = await makeApp();
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    expect(await screen.findByTestId('share-saved-later')).toBeTruthy();
    const drafts = await h.app.captures.list('u1');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ source: 'SHARE_TEXT', status: 'INBOX', candidate: { amountText: '1850.00' } });
    // The card digits of the raw text are never stored. captureId is a random UUID that can contain "1234" by chance.
    expect(JSON.stringify({ ...drafts[0], captureId: '' })).not.toContain('1234');
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
    await fireEvent.press(screen.getByTestId('share-open-inbox'));
    expect(router.replace).toHaveBeenCalledWith('/inbox');
  });

  test('replaying the same share does not create a second draft', async () => {
    const h = await makeApp();
    const view = await render(<h.wrapper><ShareImportScreen key="first" /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    await screen.findByTestId('share-saved-later');
    await view.rerender(<h.wrapper><ShareImportScreen key="replayed" /></h.wrapper>); // the same payload arrives again
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    await screen.findByTestId('share-saved-later');
    expect(await h.app.captures.list('u1')).toHaveLength(1);
  });

  test('rapid shares each get their own draft, and a double-tap on Save for later saves once', async () => {
    const h = await makeApp();
    const results = await Promise.all(
      ['a', 'b', 'c', 'd', 'e'].map((k) => h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '5' }, dedupeKey: k })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await h.app.captures.list('u1')).toHaveLength(5);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    const save = await screen.findByTestId('share-save-later');
    await fireEvent.press(save);
    await fireEvent.press(save);
    await screen.findByTestId('share-saved-later');
    expect(await h.app.captures.list('u1')).toHaveLength(6);
  });

  test('image share: the image is stored privately before anything else, OCR result goes into the draft, no expense', async () => {
    const h = await makeApp();
    h.captureFiles.sources.set(SHOT, { bytes: 1000, digest: 'd1' });
    mockPayloads.mockReturnValue([{ value: SHOT, shareType: 'image', mimeType: 'image/png' }]);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await screen.findByText('Royal Tea One');
    await fireEvent.press(screen.getByTestId('share-save-later'));
    await screen.findByTestId('share-saved-later');
    const [draft] = await h.app.captures.list('u1');
    expect(draft).toMatchObject({ source: 'SHARE_IMAGE', candidate: { amountText: '31.44', requiresReview: true } });
    expect(h.captureFiles.stored.has(draft.imageRef!)).toBe(true);
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
  });

  test('saving does not wait for OCR', async () => {
    const h = await makeApp();
    h.captureFiles.sources.set(SHOT, { bytes: 1000, digest: 'd1' });
    mockPayloads.mockReturnValue([{ value: SHOT, shareType: 'image', mimeType: 'image/png' }]);
    let finish: (lines: string[]) => void = () => undefined;
    mockRecognize.mockReturnValue(new Promise<string[]>((resolve) => { finish = resolve; })); // held open
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    await screen.findByTestId('share-saved-later');
    expect(await h.app.captures.list('u1')).toHaveLength(1);
    // Leaving the screen cancels the read, which reports share_ocr_cancelled. Wait for that here:
    // if it lands after this file's teardown, Jest 30 prints "Cannot log after tests are done"
    // and fails the run.
    await act(async () => { await screen.unmount(); });
    finish([]);
    await waitFor(() => expect(console.warn).toHaveBeenCalledWith('[trekcents]', 'share_ocr_cancelled', expect.any(String)), { timeout: 15000 });
  });

  test('a full Inbox says so, keeps the share on screen and deletes nothing', async () => {
    const h = await makeApp();
    for (let i = 0; i < CAPTURE_MAX_DRAFTS; i++) await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: `k${i}` });
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    expect(await screen.findByText('Your Inbox is full (100 items). Review or discard some, then try again.')).toBeTruthy();
    expect(screen.getByTestId('share-import')).toBeTruthy();
    expect(await h.app.captures.count('u1')).toBe(CAPTURE_MAX_DRAFTS);
  });

  test('a full disk says so and leaves no draft', async () => {
    const h = await makeApp();
    h.captureFiles.sources.set(SHOT, { bytes: 1000, digest: 'd1' });
    h.captureFiles.failNext('DISK_FULL');
    mockPayloads.mockReturnValue([{ value: SHOT, shareType: 'image', mimeType: 'image/png' }]);
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId('share-save-later'));
    expect(await screen.findByText(/out of storage/)).toBeTruthy();
    expect(await h.app.captures.list('u1')).toEqual([]);
  });

  test('not offered on iOS (the extension is PR 02b)', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const h = await makeApp();
    await render(<h.wrapper><ShareImportScreen /></h.wrapper>);
    await screen.findByTestId('share-import');
    expect(screen.queryByTestId('share-save-later')).toBeNull();
  });
});

describe('Inbox list', () => {
  test('lists this account\'s items, "Needs details" when nothing was read, never another account\'s', async () => {
    const h = await makeApp();
    await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '12.00', currencyCode: 'INR', merchant: 'Cafe' }, dedupeKey: 'a' });
    await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: 'b' });
    await h.app.captures.create({ ownerUid: 'u2', source: 'SHARE_TEXT', candidate: { amountText: '99.00', merchant: 'Secret' }, dedupeKey: 'c' });
    await render(<h.wrapper><InboxScreen /></h.wrapper>);
    expect(await screen.findByText('INR 12.00')).toBeTruthy(); // amount and merchant are separate lines (batch 7)
    expect(screen.getByText('Cafe')).toBeTruthy();
    expect(screen.getByText('Needs details')).toBeTruthy();
    expect(screen.queryByText(/Secret/)).toBeNull();
  });

  test('empty state', async () => {
    const h = await makeApp();
    await render(<h.wrapper><InboxScreen /></h.wrapper>);
    expect(await screen.findByTestId('inbox-empty')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('inbox-empty-paste'));
    expect(router.push).toHaveBeenCalledWith('/paste');
  });

  test('warns from day 25', async () => {
    const h = await makeApp();
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '5' }, dedupeKey: 'a' });
    if (!r.ok) throw new Error('create failed');
    await h.db.runAsync('UPDATE capture_drafts SET created_at = created_at - ?', [26 * 24 * 60 * 60 * 1000]);
    await render(<h.wrapper><InboxScreen /></h.wrapper>);
    expect(await screen.findByText(/Removed from your Inbox in 4 days/)).toBeTruthy();
  });

  test('Discard asks first, then deletes at once', async () => {
    const h = await makeApp();
    h.captureFiles.sources.set(SHOT, { bytes: 10, digest: 'd' });
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_IMAGE', sourceUri: SHOT });
    if (!r.ok) throw new Error('create failed');
    await render(<h.wrapper><InboxScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId(`inbox-discard-${r.draft.captureId}`));
    expect(await h.app.captures.get('u1', r.draft.captureId)).not.toBeNull(); // not yet
    await fireEvent.press(screen.getByTestId('confirm-discard-capture-yes'));
    await waitFor(() => expect(screen.queryByTestId(`inbox-item-${r.draft.captureId}`)).toBeNull());
    expect(await h.app.captures.get('u1', r.draft.captureId)).toBeNull();
    expect(h.captureFiles.stored.size).toBe(0);
  });

  test('Review opens the draft', async () => {
    const h = await makeApp();
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '5' }, dedupeKey: 'a' });
    if (!r.ok) throw new Error('create failed');
    await render(<h.wrapper><InboxScreen /></h.wrapper>);
    await fireEvent.press(await screen.findByTestId(`inbox-review-${r.draft.captureId}`));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/inbox/[id]', params: { id: r.draft.captureId } });
  });
});

describe('Review and commit', () => {
  const textDraft = async (h: Awaited<ReturnType<typeof makeApp>>) => {
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '250.00', currencyCode: 'INR', merchant: 'Cafe', description: 'Cafe' }, dedupeKey: 'a' });
    if (!r.ok) throw new Error('create failed');
    return r.draft;
  };

  test('opening a draft creates no expense; the person confirms in the normal form and exactly one expense is saved under the capture id', async () => {
    const h = await makeApp();
    await h.app.groups.setLastPayer('u1', 'g1', 'a');
    const draft = await textDraft(h);
    await render(<h.wrapper><InboxReviewScreen captureId={draft.captureId} /></h.wrapper>);
    await screen.findByTestId('share-import');
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
    expect((await h.app.captures.get('u1', draft.captureId))?.status).toBe('REVIEWING');
    await waitFor(() => expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBe(false));
    await fireEvent.press(screen.getByTestId('share-review'));
    await fireEvent.press(await screen.findByTestId('entry-save'));
    await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1));
    const [saved] = await h.app.repo.listExpenses('u1', 'g1');
    expect(saved.expense.expenseId).toBe(draft.captureId);
    await waitFor(async () => expect((await h.app.captures.get('u1', draft.captureId))?.status).toBe('COMMITTED'));
    expect((await h.app.captures.get('u1', draft.captureId))?.committedExpenseId).toBe(draft.captureId);
    expect(await h.app.captures.list('u1')).toEqual([]);
  });

  test('Cancel leaves the draft in the Inbox untouched (REVIEWING is not a lock)', async () => {
    const h = await makeApp();
    const draft = await textDraft(h);
    const view = await render(<h.wrapper><InboxReviewScreen captureId={draft.captureId} /></h.wrapper>);
    await fireEvent.press(await screen.findByText('Cancel'));
    expect(await h.app.captures.list('u1')).toHaveLength(1);
    await view.rerender(<h.wrapper><InboxReviewScreen key="restarted" captureId={draft.captureId} /></h.wrapper>); // a fresh mount, as after a restart
    expect(await screen.findByTestId('share-import')).toBeTruthy();
  });

  test('killed after the mapping was written but before COMMITTED: reopening shows "Already added", no second Add', async () => {
    const h = await makeApp();
    const draft = await textDraft(h);
    await h.app.captures.recordExpense('u1', draft.captureId, draft.captureId);
    await render(<h.wrapper><InboxReviewScreen captureId={draft.captureId} /></h.wrapper>);
    expect(await screen.findByTestId('inbox-review-added')).toBeTruthy();
    expect(screen.queryByTestId('share-import')).toBeNull();
    await waitFor(async () => expect((await h.app.captures.get('u1', draft.captureId))?.status).toBe('COMMITTED'));
  });

  test('killed after the expense was saved but before any mapping: found by id, mapped, no second Add', async () => {
    const h = await makeApp();
    const draft = await textDraft(h);
        await h.app.repo.addExpense('u1', expenseInput(draft.captureId, 25000), 'op-1');
    await render(<h.wrapper><InboxReviewScreen captureId={draft.captureId} /></h.wrapper>);
    expect(await screen.findByTestId('inbox-review-added')).toBeTruthy();
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1);
    expect((await h.app.captures.get('u1', draft.captureId))).toMatchObject({ status: 'COMMITTED', committedExpenseId: draft.captureId });
  });

  test('startup reconcile finishes drafts whose expense exists (even a deleted one) or whose mapping was recorded; others stay', async () => {
    const h = await makeApp();
    const saved = await textDraft(h);
    await h.app.repo.addExpense('u1', expenseInput(saved.captureId, 25000), 'op-r1');
    const mapped = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '1' }, dedupeKey: 'm' });
    const untouched = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '2' }, dedupeKey: 'n' });
    const other = await h.app.captures.create({ ownerUid: 'u2', source: 'SHARE_TEXT', candidate: { amountText: '3' }, dedupeKey: 'o' });
    if (!mapped.ok || !untouched.ok || !other.ok) throw new Error('create failed');
    await h.app.captures.recordExpense('u1', mapped.draft.captureId, 'some-expense');
    expect(await h.app.captures.reconcile('u1')).toBe(2);
    expect((await h.app.captures.get('u1', saved.captureId))?.status).toBe('COMMITTED');
    expect((await h.app.captures.get('u1', mapped.draft.captureId))?.status).toBe('COMMITTED');
    expect((await h.app.captures.get('u1', untouched.draft.captureId))?.status).toBe('INBOX');
    expect((await h.app.captures.get('u2', other.draft.captureId))?.status).toBe('INBOX');
    expect(await h.app.captures.reconcile('u1')).toBe(0); // idempotent
    expect((await h.app.captures.list('u1')).map((d) => d.captureId)).toEqual([untouched.draft.captureId]);
  });

  test('another account cannot open the draft by id', async () => {
    const h = await makeApp();
    const r = await h.app.captures.create({ ownerUid: 'u2', source: 'SHARE_TEXT', candidate: { amountText: '5' }, dedupeKey: 'a' });
    if (!r.ok) throw new Error('create failed');
    await render(<h.wrapper><InboxReviewScreen captureId={r.draft.captureId} /></h.wrapper>);
    expect(await screen.findByTestId('inbox-review-missing')).toBeTruthy();
    expect(screen.queryByTestId('share-import')).toBeNull();
    expect(await h.app.captures.get('u2', r.draft.captureId)).toMatchObject({ status: 'INBOX' });
  });

  test('a suggested group that became view-only is not preselected and the person is told', async () => {
    const h = await makeApp({ role: 'viewer' });
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '5' }, suggestedGroupId: 'g1', dedupeKey: 'a' });
    if (!r.ok) throw new Error('create failed');
    await render(<h.wrapper><InboxReviewScreen captureId={r.draft.captureId} /></h.wrapper>);
    expect(await screen.findByText('This group can no longer accept changes from this account.')).toBeTruthy();
    expect(screen.getByTestId('share-review').props.accessibilityState.disabled).toBe(true);
  });

  test('an image draft whose file vanished still opens, for manual entry', async () => {
    const h = await makeApp();
    h.captureFiles.sources.set(SHOT, { bytes: 10, digest: 'd' });
    const r = await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_IMAGE', sourceUri: SHOT });
    if (!r.ok) throw new Error('create failed');
    h.captureFiles.stored.clear();
    await render(<h.wrapper><InboxReviewScreen captureId={r.draft.captureId} /></h.wrapper>);
    expect(await screen.findByTestId('share-import')).toBeTruthy();
    expect(screen.getByText("We couldn't read the transaction details. You can still enter them manually.")).toBeTruthy();
  });
});

describe('Home: Capture', () => {
  test('Inbox count appears only when something is pending', async () => {
    const h = await makeApp();
    const view = await render(<HomeScreen />, { wrapper: h.wrapper });
    await screen.findByTestId('capture');
    expect(screen.queryByTestId('home-inbox')).toBeNull();
    view.unmount();
    await h.app.captures.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '5' }, dedupeKey: 'a' });
    await render(<HomeScreen />, { wrapper: h.wrapper });
    expect(await screen.findByText('Inbox (1)')).toBeTruthy();
  });

  test('the Capture menu offers Scan bill (existing scan, in the chosen group) and Review Inbox', async () => {
    const h = await makeApp();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await fireEvent.press(await screen.findByTestId('capture'));
    await fireEvent.press(await screen.findByTestId('capture-scan'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/group/[id]', params: { id: 'g1', scan: '1' } });
    await fireEvent.press(await screen.findByTestId('capture'));
    await fireEvent.press(await screen.findByTestId('capture-inbox'));
    expect(router.push).toHaveBeenCalledWith('/inbox');
  });

  test('with only a view-only group the menu explains why instead of a dead button', async () => {
    const h = await makeApp({ role: 'viewer' });
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await fireEvent.press(await screen.findByTestId('capture'));
    expect(await screen.findByText('You can only view your groups, so there is none to add an expense to.')).toBeTruthy();
    expect(screen.queryByTestId('capture-scan')).toBeNull();
    // Not a dead end: the menu leads straight to making (or joining) a group.
    expect(screen.getByTestId('capture-join')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('capture-new-group'));
    expect(await screen.findByTestId('create-group')).toBeTruthy();
    expect(screen.queryByTestId('capture-menu')).toBeNull();
  });
});

void act;
