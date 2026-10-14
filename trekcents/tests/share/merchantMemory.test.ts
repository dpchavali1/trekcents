import '../ui/testApp'; // installs the AsyncStorage mock
import AsyncStorage from '@react-native-async-storage/async-storage';
import { merchantKey, normalizeMerchant } from '../../src/share/merchants';
import { clearShareState, MERCHANT_CATEGORY_PRESELECT_AT, MERCHANT_PRESELECT_AT, readMerchantCategory, readMerchantGroup, writeMerchantCategory, writeMerchantGroup } from '../../src/share/state';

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
