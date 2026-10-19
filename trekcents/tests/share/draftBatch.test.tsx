import { makeApp } from '../ui/testApp';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ShareSession, type InboxDraftReview } from '../../src/features/sharing/ShareImportScreen';

const mockRecognize = jest.fn();
jest.mock('expo-sharing', () => ({ useIncomingShare: () => ({ sharedPayloads: [] }), clearSharedPayloads: jest.fn() }));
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
jest.mock('../../src/share/ocrNative', () => ({ nativeTextRecognizer: { recognizeLines: (uri: string) => mockRecognize(uri) } }));

const LINES = ['Starbucks', '-₹540.00', 'Oct 18, 2026', 'Shell Oil', '-₹4,210.00', 'Oct 17, 2026'];

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  await AsyncStorage.clear();
  mockRecognize.mockReset().mockResolvedValue(LINES);
});

const review = (onCommitted: jest.Mock): InboxDraftReview => ({
  captureId: 'cap1', imageUri: 'file:///cache/cap1.jpg', imageMime: 'image/jpeg', source: 'SHARE_IMAGE',
  candidate: {} as InboxDraftReview['candidate'], onCommitted, onLeave: jest.fn(),
});

test('a retained multi-transaction image reviews as a batch and retires the draft only after every item is added', async () => {
  const onCommitted = jest.fn().mockResolvedValue(undefined);
  const h = await makeApp();
  await h.app.groups.setLastPayer('u1', 'g1', 'a');
  await render(<h.wrapper><ShareSession payloads={[]} initialGroupId="g1" groupUnavailable={false} remaining={0} draft={review(onCommitted)} /></h.wrapper>);
  expect(await screen.findByText('2 expenses found')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('share-multi-all'));
  await waitFor(() => expect(screen.getByTestId('share-multi-add').props.accessibilityState.disabled).toBe(false));
  await fireEvent.press(screen.getByTestId('share-multi-add'));

  await fireEvent.press(await screen.findByTestId('share-batch-add'));
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(1));
  expect(onCommitted).not.toHaveBeenCalled(); // one of two added: the draft stays in the Inbox

  await fireEvent.press(await screen.findByTestId('share-batch-add'));
  await waitFor(async () => expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(2));
  await waitFor(() => expect(onCommitted).toHaveBeenCalledTimes(1));
  const ids = (await h.app.repo.listExpenses('u1', 'g1')).map((e) => e.expense.expenseId);
  expect(ids).toContain(onCommitted.mock.calls[0][0]);
});
