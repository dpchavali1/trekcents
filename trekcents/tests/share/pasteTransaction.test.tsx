import { makeApp } from '../ui/testApp';
import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { PasteScreen } from '../../src/features/capture/PasteScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { MAX_SHARED_TEXT } from '../../src/share/parser';
import { writeRecentGroup } from '../../src/share/state';
import { START } from '../data/harness';
import { candidateFromEnvelope, candidateFromText } from '../../src/features/inbox/draftCandidate';

jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(), hasStringAsync: jest.fn(), setStringAsync: jest.fn() }));
const mockClear = jest.fn();
jest.mock('expo-sharing', () => ({ useIncomingShare: () => ({ sharedPayloads: [] }), clearSharedPayloads: (...a: unknown[]) => mockClear(...a) }));

const getString = Clipboard.getStringAsync as jest.Mock;
const SMS = 'INR 1,850.00 spent at UBER using card ending 1234.';

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.replaceProperty(Platform, 'OS', 'ios');
  await AsyncStorage.clear();
  getString.mockReset();
  mockClear.mockClear();
  (router.replace as jest.Mock).mockClear();
  (router.push as jest.Mock).mockClear();
});

async function addSecondGroup(h: Awaited<ReturnType<typeof makeApp>>, role: 'owner' | 'viewer' = 'owner') {
  await h.app.repo.upsertServerGroup('g2', {
    schemaVersion: 2, name: 'Flat', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: START, createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1',
  });
  await h.app.repo.upsertServerParticipant('g2', {
    participantId: 'c', displayName: 'C', effectiveFromDate: START, joiningPolicy: 'RETROACTIVE', addedAt: 0, addedByUid: 'u1',
    isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1',
  });
  await h.app.groups.upsertMembership('u1', 'g2', role, false);
}

describe('Paste view', () => {
  test('never reads the clipboard on mount or while it is open', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await screen.findByTestId('paste-input');
    expect(getString).not.toHaveBeenCalled();
    expect(Clipboard.hasStringAsync).not.toHaveBeenCalled();
  });

  test('Paste reads the clipboard once, only on tap, into an editable box', async () => {
    getString.mockResolvedValue(SMS);
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.press(await screen.findByTestId('paste-button'));
    await waitFor(() => expect(screen.getByTestId('paste-input').props.value).toBe(SMS));
    expect(getString).toHaveBeenCalledTimes(1);
    await fireEvent.changeText(screen.getByTestId('paste-input'), `${SMS} edited`);
    expect(screen.getByTestId('paste-input').props.value).toBe(`${SMS} edited`);
  });

  test.each([['', /clipboard is empty/i], ['   \n ', /clipboard is empty/i]])('an empty clipboard (%j) says so and changes nothing', async (value, copy) => {
    getString.mockResolvedValue(value);
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.press(await screen.findByTestId('paste-button'));
    expect(await screen.findByText(copy)).toBeTruthy();
    expect(screen.getByTestId('paste-input').props.value).toBe('');
    expect(screen.getByTestId('paste-review').props.accessibilityState.disabled).toBe(true);
  });

  test('a denied or cancelled read explains that typing still works and keeps what was typed', async () => {
    getString.mockRejectedValue(new Error('denied'));
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), 'typed');
    await fireEvent.press(screen.getByTestId('paste-button'));
    expect(await screen.findByText(/Couldn't read the clipboard/)).toBeTruthy();
    expect(screen.getByTestId('paste-input').props.value).toBe('typed');
  });

  test('input is capped to the parser limit, also for a huge clipboard', async () => {
    getString.mockResolvedValue('x'.repeat(MAX_SHARED_TEXT + 500));
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    expect(screen.getByTestId('paste-input').props.maxLength).toBe(MAX_SHARED_TEXT);
    await fireEvent.press(await screen.findByTestId('paste-button'));
    await waitFor(() => expect(screen.getByTestId('paste-input').props.value).toHaveLength(MAX_SHARED_TEXT));
    expect(await screen.findByText(/was shortened/)).toBeTruthy();
  });

  test('buttons carry accessibility labels', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    expect(await screen.findByLabelText('Paste from clipboard')).toBeTruthy();
    expect(screen.getByLabelText('Transaction text')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save to Inbox' })).toBeTruthy();
  });
});

describe('Paste: Inbox and review handoff', () => {
  test('Save to Inbox stores the parsed candidate only (source PASTE), no group, no expense', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
    await fireEvent.press(screen.getByTestId('paste-save'));
    expect(await screen.findByTestId('paste-saved')).toBeTruthy();
    const drafts = await h.app.captures.list('u1');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ source: 'PASTE', status: 'INBOX', candidate: { amountText: '1850.00', currencyCode: 'INR' } });
    expect(drafts[0].suggestedGroupId).toBeUndefined();
    expect(JSON.stringify(drafts[0])).not.toContain('card ending');
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
  });

  test('a pasted list of transactions is saved as one draft each, and pasting it again adds none', async () => {
    const LIST = 'Starbucks\n-₹540.00\nOct 18, 2026\nShell Oil\n-₹4,210.00\nOct 17, 2026\nTarget\n-₹6,400.00\nOct 16, 2026';
    const h = await makeApp();
    for (let i = 0; i < 2; i++) {
      const view = await render(<PasteScreen />, { wrapper: h.wrapper });
      await fireEvent.changeText(await screen.findByTestId('paste-input'), LIST);
      await fireEvent.press(screen.getByTestId('paste-save'));
      await screen.findByTestId('paste-saved');
      await view.unmount();
    }
    const drafts = await h.app.captures.list('u1');
    expect(drafts.map((d) => d.candidate?.amountText).sort()).toEqual(['4210.00', '540.00', '6400.00']);
    expect(JSON.stringify(drafts)).not.toContain('Starbucks\n');
  });

  test('text with no amount can still be saved to the Inbox', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), 'Dinner with the team last night');
    await fireEvent.press(screen.getByTestId('paste-save'));
    expect(await screen.findByTestId('paste-saved')).toBeTruthy();
    const [d] = await h.app.captures.list('u1');
    expect(d.candidate).toMatchObject({ requiresReview: true });
    expect(d.candidate?.amountText).toBeUndefined();
  });

  test('pasting the same text twice keeps one draft', async () => {
    const h = await makeApp();
    for (let i = 0; i < 2; i++) {
      const view = await render(<PasteScreen />, { wrapper: h.wrapper });
      await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
      await fireEvent.press(screen.getByTestId('paste-save'));
      await screen.findByTestId('paste-saved');
      await view.unmount();
    }
    expect(await h.app.captures.list('u1')).toHaveLength(1);
  });

  test.each([
    ['Your OTP is 482913 for INR 900 purchase. Do not share.'],
    ['Refund of INR 300 from ZOMATO processed.'],
  ])('a rejected message is not stored in the Inbox: %s', async (text) => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), text);
    await fireEvent.press(screen.getByTestId('paste-save'));
    expect(await screen.findByText(/wasn't saved/)).toBeTruthy();
    expect(await h.app.captures.list('u1')).toHaveLength(0);
  });

  test('Review expense uses the normal share review; nothing is saved until Add, and the OS share is untouched', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
    await fireEvent.press(screen.getByTestId('paste-review'));
    expect(await screen.findByTestId('share-import')).toBeTruthy();
    expect(await screen.findByText(/INR 1850.00|INR 1,850.00/)).toBeTruthy();
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
    await fireEvent.press(screen.getByText('Cancel'));
    expect(mockClear).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith('/');
  });

  test('Cancel on the paste view leaves without saving anything or touching the clipboard', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
    (router.back as jest.Mock).mockClear();
    await fireEvent.press(screen.getByTestId('paste-cancel'));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(getString).not.toHaveBeenCalled();
    expect(await h.app.captures.list('u1')).toHaveLength(0);
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(0);
  });

  test('a message with two plausible amounts in the review offers both and does not pre-pick one-tap', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), 'Paid INR 500 to Ravi. Paid USD 600 to Sita.');
    await fireEvent.press(screen.getByTestId('paste-review'));
    expect(await screen.findByTestId('share-alternatives')).toBeTruthy();
    expect(screen.getByText('INR 500')).toBeTruthy();
    expect(screen.getByText('USD 600')).toBeTruthy();
    expect(screen.queryByTestId('share-quick')).toBeNull();
  });

  test('an ambiguous bare "$" asks for confirmation in the review', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), '$42.18 charged at COSTCO.');
    await fireEvent.press(screen.getByTestId('paste-review'));
    expect(await screen.findByText('We assumed US dollars ($). Check the currency before adding.')).toBeTruthy();
    expect(screen.queryByTestId('share-quick')).toBeNull();
  });
});

describe('Sensitive text is never kept', () => {
  test.each([
    ['PAN', 'Card 4111 1111 1111 1111 exp 12/29 CVV 123'],
    ['PIN', 'my bank PIN is 4821 do not tell'],
    ['sign-in code', 'Use 482193 to sign in'],
    ['passcode', 'Door passcode 55 and 9911'],
  ])('%s: not saved from Paste', async (_l, text) => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), text);
    await fireEvent.press(screen.getByTestId('paste-save'));
    expect(await screen.findByText(/wasn't saved/)).toBeTruthy();
    expect(await h.app.captures.list('u1')).toHaveLength(0);
  });

  test('sensitive text becomes an empty placeholder on the iOS envelope path and the helper', () => {
    expect(candidateFromText('Use 482193 to sign in', 'c', 0)).toEqual({ requiresReview: true });
    const env = { candidateId: 'e', sourceKind: 'TEXT', text: 'CVV 123 for card 4111111111111111' } as never;
    expect(candidateFromEnvelope(env, 0)).toEqual({ requiresReview: true });
  });

  test('long digit runs are masked to the last 4 in the no-amount fallback', () => {
    const c = candidateFromText('Account 123456789012 is the one for rent', 'c', 0);
    expect(c.description).toContain('********9012');
    expect(c.description).not.toContain('123456789012');
  });
});

describe('Paste details', () => {
  test('saving the same text again says it is already in the Inbox', async () => {
    const h = await makeApp();
    for (const expected of ['Saved to your Inbox', 'Already in your Inbox']) {
      const view = await render(<PasteScreen />, { wrapper: h.wrapper });
      await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
      await fireEvent.press(screen.getByTestId('paste-save'));
      expect(await screen.findByText(expected)).toBeTruthy();
      await view.unmount();
    }
  });

  test('a rejected pasted text offers no Save for later in the review', async () => {
    const h = await makeApp();
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), 'Refund of INR 300 from ZOMATO processed.');
    await fireEvent.press(screen.getByTestId('paste-review'));
    await screen.findByTestId('share-import');
    expect(screen.queryByTestId('share-save-later')).toBeNull();
  });
});

describe('Last-used group default', () => {
  const open = async (h: Awaited<ReturnType<typeof makeApp>>) => {
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), SMS);
    await fireEvent.press(screen.getByTestId('paste-review'));
    await screen.findByTestId('share-import');
  };

  test('the last-used writable group is preselected, explained, and can be changed', async () => {
    const h = await makeApp();
    await addSecondGroup(h);
    await writeRecentGroup('u1', 'g2');
    await open(h);
    await waitFor(() => expect(screen.getByTestId('share-group-g2').props.accessibilityLabel).toBe('Flat, selected'));
    expect(screen.getByText('Preselected: the group you used last. Tap another to change it.')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('share-group-g1'));
    await waitFor(() => expect(screen.queryByText('Preselected: the group you used last. Tap another to change it.')).toBeNull());
  });

  test('a last-used default never shows the one-tap card', async () => {
    const h = await makeApp();
    await addSecondGroup(h);
    await writeRecentGroup('u1', 'g2');
    await render(<PasteScreen />, { wrapper: h.wrapper });
    await fireEvent.changeText(await screen.findByTestId('paste-input'), 'INR 640.00 paid to ACMEFOODS on 2026-10-12');
    await fireEvent.press(screen.getByTestId('paste-review'));
    await screen.findByTestId('share-last-used-note');
    expect(screen.queryByTestId('share-quick')).toBeNull();
  });

  test('nothing is preselected when the last group is now view-only', async () => {
    const h = await makeApp();
    await addSecondGroup(h, 'viewer');
    await writeRecentGroup('u1', 'g2');
    await open(h);
    // g1 is the only writable group so it is the (existing) single-group default, never the view-only one.
    await waitFor(() => expect(screen.getByTestId('share-group-g1').props.accessibilityLabel).toBe('Trip, selected'));
    expect(screen.queryByText(/Preselected: the group you used last/)).toBeNull();
  });

  test('nothing is preselected when the last group no longer exists', async () => {
    const h = await makeApp();
    await addSecondGroup(h);
    await writeRecentGroup('u1', 'gone');
    await open(h);
    await screen.findByTestId('share-group-g2');
    expect(screen.getByTestId('share-group-g1').props.accessibilityLabel).toBe('Trip');
    expect(screen.getByTestId('share-group-g2').props.accessibilityLabel).toBe('Flat');
  });

  test('another account\'s last group is ignored', async () => {
    const h = await makeApp();
    await addSecondGroup(h);
    await writeRecentGroup('someone-else', 'g2');
    await open(h);
    await screen.findByTestId('share-group-g2');
    expect(screen.getByTestId('share-group-g2').props.accessibilityLabel).toBe('Flat');
  });
});

describe('Home: Paste transaction', () => {
  test('the Capture menu offers Paste transaction, which opens the paste view without reading the clipboard', async () => {
    const h = await makeApp();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await fireEvent.press(await screen.findByTestId('capture'));
    await fireEvent.press(await screen.findByTestId('capture-paste'));
    expect(router.push).toHaveBeenCalledWith('/paste');
    expect(getString).not.toHaveBeenCalled();
  });
});
