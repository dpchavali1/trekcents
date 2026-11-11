// Review 11-11 #5: a failed erase of the iOS App Group store must reach the caller, so a reset or account switch stays
// journaled and retries, instead of finishing with a pending envelope, snapshot or owner binding still on disk.
const mockClearAll = jest.fn(async () => undefined);
jest.mock('../../src/data/shareBridge', () => ({ getShareBridge: () => ({ clearAll: () => mockClearAll() }) }));
jest.mock('expo-sharing', () => ({ clearSharedPayloads: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({ multiRemove: jest.fn(async () => undefined) }));

import { clearShareState } from '../../src/share/state';

beforeEach(() => mockClearAll.mockReset().mockResolvedValue(undefined));

test('rejects when the native store could not be erased, and a retry succeeds', async () => {
  mockClearAll.mockRejectedValueOnce(new Error('NSCocoaErrorDomain 513: permission denied'));
  await expect(clearShareState()).rejects.toThrow('permission denied');
  await expect(clearShareState()).resolves.toBeUndefined();
  expect(mockClearAll).toHaveBeenCalledTimes(2);
});

test('resolves when the store was erased (or was already absent)', async () => {
  await expect(clearShareState()).resolves.toBeUndefined();
});
