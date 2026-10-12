import { CANDIDATE_TTL_MS, candidateFromImage, parseSharedText } from '../../src/share/parser';
import { isExpired } from '../../src/share/retention';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('expo-sharing', () => ({ clearSharedPayloads: jest.fn() }));
// eslint-disable-next-line import/first
import * as Sharing from 'expo-sharing';
// eslint-disable-next-line import/first
import { clearIncomingShare, clearShareState, readRecentGroup, writeRecentGroup } from '../../src/share/state';

describe('candidate retention', () => {
  test('a candidate lapses at its expiry and the TTL is within the 24h staging cap', () => {
    const c = parseSharedText('INR 500 spent at SHOP', 'c1', 1000);
    expect(c.expiresAt - c.createdAt).toBe(CANDIDATE_TTL_MS);
    expect(CANDIDATE_TTL_MS).toBeLessThanOrEqual(24 * 3600 * 1000);
    expect(isExpired(c, c.expiresAt - 1)).toBe(false);
    expect(isExpired(c, c.expiresAt)).toBe(true);
    expect(isExpired(candidateFromImage('i', 5), 5 + CANDIDATE_TTL_MS)).toBe(true);
  });
});

describe('pending share state', () => {
  test('recent group is remembered per account only', async () => {
    await writeRecentGroup('u1', 'g1');
    expect(await readRecentGroup('u1')).toBe('g1');
    expect(await readRecentGroup('u2')).toBeNull();
  });
  test('reset clears the OS payload and the recent group; cancel clears only the payload', async () => {
    await writeRecentGroup('u1', 'g1');
    clearIncomingShare();
    expect(Sharing.clearSharedPayloads).toHaveBeenCalledTimes(1);
    expect(await readRecentGroup('u1')).toBe('g1');
    await clearShareState();
    expect(Sharing.clearSharedPayloads).toHaveBeenCalledTimes(2);
    expect(await readRecentGroup('u1')).toBeNull();
  });
  test('a missing native module does not break clearing', async () => {
    (Sharing.clearSharedPayloads as jest.Mock).mockImplementationOnce(() => { throw new Error('unavailable'); });
    await expect(clearShareState()).resolves.toBeUndefined();
  });
});
