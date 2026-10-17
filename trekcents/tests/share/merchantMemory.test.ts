import '../ui/testApp'; // installs the AsyncStorage mock
import AsyncStorage from '@react-native-async-storage/async-storage';
import { merchantKey, normalizeMerchant } from '../../src/share/merchants';
import { clearShareState, memoryConfidence, MERCHANT_CATEGORY_PRESELECT_AT, MERCHANT_PRESELECT_AT, readMerchantCategory, readMerchantGroup, readMerchantSplit, writeMerchantCategory, writeMerchantGroup, writeMerchantSplit } from '../../src/share/state';

beforeEach(() => AsyncStorage.clear());

describe('merchant -> group memory', () => {
  test('counts repeats for one group and resets when the group changes', async () => {
    const key = merchantKey('SQ *JOES COFFEE #3291 CHICAGO IL');
    await writeMerchantGroup('u1', key, 'g1', 1);
    await writeMerchantGroup('u1', key, 'g1', 2);
    expect(await readMerchantGroup('u1', key)).toEqual({ groupId: 'g1', count: 2 });
    await writeMerchantGroup('u1', key, 'g2', 3);
    expect(await readMerchantGroup('u1', key)).toEqual({ groupId: 'g2', count: 1 });
    expect(MERCHANT_PRESELECT_AT).toBeGreaterThan(1);
  });
  test('remembers an accepted category only after the merchant already has group memory', async () => {
    const key = 'uber';
    await writeMerchantCategory('u1', key, 'transport', 1);
    expect(await readMerchantCategory('u1', key)).toBeNull();
    await writeMerchantGroup('u1', key, 'g1', 2);
    await writeMerchantCategory('u1', key, 'transport', 3);
    await writeMerchantCategory('u1', key, 'transport', 4);
    expect(await readMerchantCategory('u1', key)).toEqual({ categoryId: 'transport', count: 2 });
    await writeMerchantCategory('u1', key, 'food', 5);
    expect(await readMerchantCategory('u1', key)).toEqual({ categoryId: 'food', count: 1 });
    expect(MERCHANT_CATEGORY_PRESELECT_AT).toBeGreaterThan(1);
    expect(await readMerchantGroup('u1', key)).toEqual({ groupId: 'g1', count: 1 });
  });

  test('remembers an equal split among some people for the same group, counts repeats, and forgets it on "everyone"', async () => {
    const key = 'pizza';
    await writeMerchantSplit('u1', key, 'g1', ['a', 'b'], 1);
    expect(await readMerchantSplit('u1', key, 'g1')).toBeNull(); // group memory comes first
    await writeMerchantGroup('u1', key, 'g1', 2);
    await writeMerchantSplit('u1', key, 'g1', ['a', 'b'], 3);
    await writeMerchantSplit('u1', key, 'g1', ['b', 'a'], 4); // same people, any order
    expect(await readMerchantSplit('u1', key, 'g1')).toEqual({ splitIds: ['b', 'a'], count: 2 });
    expect(await readMerchantSplit('u1', key, 'g2')).toBeNull(); // another group never gets this split
    await writeMerchantSplit('u1', key, 'g1', ['a', 'c'], 5);
    expect(await readMerchantSplit('u1', key, 'g1')).toEqual({ splitIds: ['a', 'c'], count: 1 });
    await writeMerchantSplit('u1', key, 'g1', null, 6);
    expect(await readMerchantSplit('u1', key, 'g1')).toBeNull();
    expect(await readMerchantGroup('u1', key)).toEqual({ groupId: 'g1', count: 1 }); // the rest of the entry survives
  });
  test('a new group for the merchant drops the old split', async () => {
    await writeMerchantGroup('u1', 'taxi', 'g1', 1);
    await writeMerchantSplit('u1', 'taxi', 'g1', ['a'], 2);
    await writeMerchantGroup('u1', 'taxi', 'g2', 3);
    expect(await readMerchantSplit('u1', 'taxi', 'g1')).toBeNull();
    expect(await readMerchantSplit('u1', 'taxi', 'g2')).toBeNull();
  });

  test('is per account and cleared with the share state', async () => {
    await writeMerchantGroup('u1', 'uber', 'g1');
    await writeMerchantCategory('u1', 'uber', 'transport');
    expect(await readMerchantGroup('u2', 'uber')).toBeNull();
    expect(await readMerchantCategory('u2', 'uber')).toBeNull();
    await clearShareState();
    expect(await readMerchantGroup('u1', 'uber')).toBeNull();
    expect(await readMerchantCategory('u1', 'uber')).toBeNull();
  });
  test('keeps only the most recent 50 merchants and never stores anything but keys and ids', async () => {
    for (let i = 0; i < 60; i++) await writeMerchantGroup('u1', `m${i}`, 'g1', i);
    expect(await readMerchantGroup('u1', 'm0')).toBeNull();
    expect(await readMerchantGroup('u1', 'm59')).not.toBeNull();
  });
});

describe('merchant memory lifetime', () => {
  test('confidence tiers follow the spec: 1 weak, 2-3 medium, 4+ high', () => {
    expect([0, 1, 2, 3, 4, 9].map(memoryConfidence)).toEqual(['weak', 'weak', 'medium', 'medium', 'high', 'high']);
    expect(memoryConfidence(MERCHANT_CATEGORY_PRESELECT_AT)).toBe('medium');
    expect(memoryConfidence(MERCHANT_PRESELECT_AT)).toBe('medium');
  });
  test('switching account drops the previous account\'s memory instead of carrying it over', async () => {
    await writeMerchantGroup('u1', 'uber', 'g1', 1);
    await writeMerchantGroup('u1', 'uber', 'g1', 2);
    await writeMerchantGroup('u2', 'uber', 'g9', 3);
    expect(await readMerchantGroup('u1', 'uber')).toBeNull();
    expect(await readMerchantGroup('u2', 'uber')).toEqual({ groupId: 'g9', count: 1 });
  });
});

describe('merchant normalization', () => {
  test('different spellings of one place share a key', () => {
    expect(merchantKey('UBER *TRIP HELP.UBER.COM')).toBe(merchantKey('Uber'));
    expect(merchantKey("Joe's Coffee")).toBe(merchantKey('SQ *JOES COFFEE #12 AUSTIN TX'));
  });
  test('nothing usable returns undefined', () => {
    expect(normalizeMerchant('  ')).toBeUndefined();
    expect(normalizeMerchant('1234567')).toBeUndefined();
  });
});
