// The split sheet's share modes (roadmap E3): hidden unless advancedSplits is on, a live remainder, and Done hands
// the typed values back to the form.
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import type { ParticipantDoc } from '../../src/domain/schema';
import { emptyEntry, type EntryContext } from '../../src/features/expenses/entryForm';
import { SplitSheet } from '../../src/features/expenses/SplitSheet';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
let mockAdvanced = true;
let mockItemization = false;
jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) =>
    f === 'advancedSplits' ? mockAdvanced : f === 'receiptItemization' ? mockItemization : false,
}));

const people = [
  { participantId: 'a', displayName: 'Asha', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'b', displayName: 'Balu', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
] as unknown as ParticipantDoc[];
const ctx: EntryContext = { groupId: 'g1', currencyCode: 'INR', accountingStartDate: '2026-10-01', participants: people };
const state = { ...emptyEntry('2026-10-08', 'a'), amountText: '450' };

test('splitting by amount shows what is left and returns the typed amounts', async () => {
  mockAdvanced = true;
  const onDone = jest.fn();
  await render(<SplitSheet visible state={state} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  await user.press(screen.getByTestId('split-exact'));
  await user.type(screen.getByTestId('split-share-a'), '300');
  expect(screen.getByText('₹150.00 is still to be split.')).toBeTruthy();
  await user.type(screen.getByTestId('split-share-b'), '150');
  expect(screen.getByText('All of it is split.')).toBeTruthy();
  await user.press(screen.getByTestId('split-done'));
  expect(onDone).toHaveBeenCalledWith({ splitIds: null, shareMode: 'EXACT', shareTexts: { a: '300', b: '150' }, preJoinOk: null, itemDraft: null });
});

test('shares start at 1 for everyone', async () => {
  mockAdvanced = true;
  await render(<SplitSheet visible state={state} ctx={ctx} people={people} onDone={() => {}} onClose={() => {}} />);
  await userEvent.setup().press(screen.getByTestId('split-weighted'));
  expect(screen.getByTestId('split-share-a').props.value).toBe('1');
  expect(screen.getByTestId('split-share-b').props.value).toBe('1');
});

test('share modes are hidden with the flag off', async () => {
  mockAdvanced = false;
  await render(<SplitSheet visible state={state} ctx={ctx} people={people} onDone={() => {}} onClose={() => {}} />);
  expect(screen.queryByTestId('split-exact')).toBeNull();
  expect(screen.queryByTestId('split-items')).toBeNull();
  expect(screen.getByTestId('split-some')).toBeTruthy();
});

test('splitting by item sets the amount and an exact split, and keeps the rows for the next open', async () => {
  mockAdvanced = true;
  mockItemization = true;
  const onDone = jest.fn();
  await render(<SplitSheet visible state={state} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  await user.press(screen.getByTestId('split-items'));
  const key = screen.getAllByTestId(/^itemize-name-/)[0].props.testID.replace('itemize-name-', '');
  await user.type(screen.getByTestId(`itemize-name-${key}`), 'Pizza');
  await user.type(screen.getByTestId(`itemize-price-${key}`), '300');
  expect(screen.getByText('Pick who had Pizza.')).toBeTruthy();
  await user.press(screen.getByTestId(`itemize-person-${key}-a`));
  await user.press(screen.getByTestId('itemize-add'));
  const key2 = screen.getAllByTestId(/^itemize-name-/)[1].props.testID.replace('itemize-name-', '');
  await user.type(screen.getByTestId(`itemize-price-${key2}`), '100');
  await user.press(screen.getByTestId(`itemize-everyone-${key2}`));
  await user.type(screen.getByTestId('itemize-extra-TIP'), '40');
  expect(screen.getByText('Total ₹440.00')).toBeTruthy();
  await user.press(screen.getByTestId('split-done'));
  // Asha 350 of 400 items, Balu 50: the tip follows (35 / 5).
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({
    amountText: '440.00', shareMode: 'EXACT', splitIds: null, shareTexts: { a: '385.00', b: '55.00' },
    itemDraft: expect.objectContaining({ items: expect.any(Array) }),
  }));
});

test('Done stays disabled until typed shares are valid and cover the full amount', async () => {
  mockAdvanced = true;
  const onDone = jest.fn();
  await render(<SplitSheet visible state={state} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  await user.press(screen.getByTestId('split-exact'));
  expect(screen.getByTestId('split-done')).toBeDisabled();
  await user.type(screen.getByTestId('split-share-a'), '300');
  expect(screen.getByTestId('split-done')).toBeDisabled();
  await user.press(screen.getByTestId('split-done'));
  expect(onDone).not.toHaveBeenCalled();
  await user.type(screen.getByTestId('split-share-b'), '150');
  expect(screen.getByTestId('split-done')).toBeEnabled();
});

test('itemization includes founding members for an expense before the accounting start', async () => {
  mockAdvanced = true;
  mockItemization = true;
  const onDone = jest.fn();
  await render(<SplitSheet visible state={{ ...state, expenseDate: '2026-09-30' }} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  await user.press(screen.getByTestId('split-items'));
  const key = screen.getAllByTestId(/^itemize-name-/)[0].props.testID.replace('itemize-name-', '');
  await user.type(screen.getByTestId(`itemize-price-${key}`), '100');
  await user.press(screen.getByTestId(`itemize-everyone-${key}`));
  await user.press(screen.getByTestId('split-done'));
  expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ shareTexts: { a: '50.00', b: '50.00' }, preJoinOk: null }));
});
