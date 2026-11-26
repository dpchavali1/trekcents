import { act, render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { HIGHLIGHTS, WHATS_NEW, WHATS_NEW_ID, shouldShowWhatsNew, visibleHighlights, visibleWhatsNew } from '../../src/help/highlights';
import { HELP, helpFor } from '../../src/help/content';
import { WhatsNewCard } from '../../src/features/app/WhatsNewCard';
import { markWhatsNewSeen, readWhatsNewDue } from '../../src/features/app/whatsNewStore';

jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
const mockOn = { set: new Set<string>() };
jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) => mockOn.set.has(f),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const AsyncStorage = require('@react-native-async-storage/async-storage');

const ids = (platform: 'app' | 'web') => helpFor(platform).flatMap((g) => g.entries.map((x) => x.id));

beforeEach(async () => { mockOn.set = new Set(); await AsyncStorage.clear(); });

test('Help hides sections for features whose flag is off, and shows them when on', () => {
  expect(ids('app')).not.toEqual(expect.arrayContaining(['advanced-splits']));
  for (const hidden of ['advanced-splits', 'several-payers', 'itemize', 'recurring', 'payment-request', 'splitwise-import', 'share-several', 'merchant-memory']) {
    expect(ids('app')).not.toContain(hidden);
    expect(ids('web')).not.toContain(hidden);
  }
  mockOn.set = new Set(['advancedSplits']);
  expect(ids('app')).toContain('advanced-splits');
  expect(ids('app')).not.toContain('several-payers');
  expect(ids('app')).not.toContain('itemize');
  mockOn.set = new Set(['advancedSplits', 'multiplePayers', 'receiptItemization', 'recurringExpenses', 'settlementRequests', 'splitwiseImport', 'merchantMemory', 'multiTransactionScreenshot']);
  expect(ids('app')).toEqual(expect.arrayContaining(['several-payers', 'itemize', 'recurring', 'payment-request', 'merchant-memory', 'share-several']));
  expect(ids('app')).not.toContain('splitwise-import'); // web only
  expect(ids('web')).toContain('splitwise-import');
});

test('Splitwise import needs both its own flag and advancedSplits', () => {
  mockOn.set = new Set(['splitwiseImport']);
  expect(ids('web')).not.toContain('splitwise-import');
});

test('every Help entry is written in all three languages', () => {
  for (const g of HELP) for (const x of g.entries) for (const l of ['en', 'hi', 'te'] as const) {
    expect(x.q[l].trim().length).toBeGreaterThan(3);
    expect(x.a[l].trim().length).toBeGreaterThan(20);
    expect(x.a[l]).not.toMatch(/\{0\}|\\n/);
  }
});

test('highlights and what is new are flag-gated, trilingual and claim no numbers or ratings', () => {
  expect(visibleHighlights().map((x) => x.id)).toEqual(['offline', 'exact', 'latecomers', 'control']);
  mockOn.set = new Set(['smartParserV2', 'advancedSplits']);
  expect(visibleHighlights().map((x) => x.id)).toEqual(['share', 'splits', 'offline', 'exact', 'latecomers', 'control']);
  expect(visibleWhatsNew('app').map((x) => x.id)).not.toContain('wn-scan-items');
  mockOn.set = new Set(['smartParserV2', 'advancedSplits', 'receiptItemization']);
  expect(visibleHighlights().map((x) => x.id)).toEqual(['share', 'scan', 'splits', 'offline', 'exact', 'latecomers', 'control']);
  expect(visibleWhatsNew('app')[0].id).toBe('wn-scan-items');
  expect(visibleWhatsNew('web').map((x) => x.id)).not.toContain('wn-scan-items');
  mockOn.set = new Set(['smartParserV2', 'advancedSplits']);
  expect(visibleWhatsNew('web').map((x) => x.id)).toContain('wn-splits');
  expect(visibleWhatsNew('web').map((x) => x.id)).not.toContain('wn-screenshots');
  expect(visibleWhatsNew('app').map((x) => x.id)).not.toContain('wn-splitwise');
  for (const x of [...HIGHLIGHTS, ...WHATS_NEW]) for (const l of ['en', 'hi', 'te'] as const) {
    expect(x.headline[l].length).toBeGreaterThan(3);
    expect(x.proof[l].length).toBeGreaterThan(10);
    expect(x.proof.en + x.headline.en).not.toMatch(/bank connection|link your bank|#1|rated|stars|\d+%|\d+ users/i);
  }
});

test('a fresh install never sees what is new, and records the current release', async () => {
  expect(shouldShowWhatsNew(null)).toBe(false);
  expect(await readWhatsNewDue()).toBe(false);
  expect(await AsyncStorage.getItem('monisplit.whatsNew.seen.v1')).toBe(WHATS_NEW_ID);
  expect(await readWhatsNewDue()).toBe(false);
});

test('what is new is due after an update until the current id is stored, then never again', async () => {
  expect(shouldShowWhatsNew('older-release')).toBe(true);
  expect(shouldShowWhatsNew(WHATS_NEW_ID)).toBe(false);
  await AsyncStorage.setItem('monisplit.whatsNew.seen.v1', 'older-release');
  expect(await readWhatsNewDue()).toBe(true);
  await markWhatsNewSeen();
  expect(await readWhatsNewDue()).toBe(false);
});

test('the card shows once, dismisses, and stays gone after a remount', async () => {
  const user = userEvent.setup();
  await AsyncStorage.setItem('monisplit.whatsNew.seen.v1', 'older-release');
  await render(<WhatsNewCard />);
  expect(await screen.findByText("What's new in MoniSplit")).toBeOnTheScreen();
  expect(screen.getByLabelText("Dismiss what's new")).toBeOnTheScreen();
  await user.press(screen.getByTestId('whats-new-dismiss'));
  expect(screen.queryByTestId('whats-new')).toBeNull();
  await screen.unmount();
  await render(<WhatsNewCard />);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(screen.queryByTestId('whats-new')).toBeNull();
});

test('storage failure means no card rather than a crash', async () => {
  jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('boom'));
  expect(await readWhatsNewDue()).toBe(false);
});
