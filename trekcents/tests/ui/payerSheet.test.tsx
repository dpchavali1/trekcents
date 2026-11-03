// The payer sheet (roadmap E4c): the chosen payer starts with the whole amount, a live line says what is unpaid, and
// Done hands the typed amounts back. "Several people" is hidden unless advancedSplits is on.
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import type { ParticipantDoc } from '../../src/domain/schema';
import { emptyEntry, type EntryContext } from '../../src/features/expenses/entryForm';
import { ExpenseForm } from '../../src/features/expenses/ExpenseForm';
import { PayerSheet } from '../../src/features/expenses/PayerSheet';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
let mockAdvanced = true;
jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) => (f === 'advancedSplits' ? mockAdvanced : false),
}));

const people = [
  { participantId: 'a', displayName: 'Asha', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'b', displayName: 'Balu', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
] as unknown as ParticipantDoc[];
const ctx: EntryContext = { groupId: 'g1', currencyCode: 'INR', accountingStartDate: '2026-10-01', participants: people };
const state = { ...emptyEntry('2026-10-08', 'a'), amountText: '1000' };

test('the payer starts with the whole amount; typed amounts come back on Done', async () => {
  const onDone = jest.fn();
  await render(<PayerSheet visible state={state} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  expect(screen.getByTestId('payer-amount-a').props.value).toBe('1000');
  expect(screen.getByText('All of it is paid.')).toBeTruthy();
  await user.clear(screen.getByTestId('payer-amount-a'));
  await user.type(screen.getByTestId('payer-amount-a'), '400');
  expect(screen.getByText('₹600.00 is still to be paid by someone.')).toBeTruthy();
  await user.type(screen.getByTestId('payer-amount-b'), '600');
  await user.press(screen.getByTestId('payer-done'));
  expect(onDone).toHaveBeenCalledWith({ payerTexts: { a: '400', b: '600' } });
});

const form = (s = state) => (
  <ExpenseForm state={s} onChange={() => {}} errors={[]} ctx={ctx} payers={people} today="2026-10-08"
    onChangeCategory={() => {}} onPickCurrency={() => {}} onChangeSplit={() => {}} onSeveralPayers={() => {}}
    photo={{ attached: false, onAdd: () => {}, onRemove: () => {} }} />
);

test('"Several people" is hidden with the flag off, and shown for an expense already paid that way', async () => {
  mockAdvanced = false;
  await render(form());
  expect(screen.queryByTestId('entry-payer-several')).toBeNull();
  await render(form({ ...state, payerTexts: { a: '400', b: '600' } }));
  expect(screen.getByTestId('entry-payer-several')).toBeTruthy();
  expect(screen.getByText('Asha ₹400.00, Balu ₹600.00')).toBeTruthy();
  mockAdvanced = true;
});

test('invalid contributions never show a success message or allow Done', async () => {
  const onDone = jest.fn();
  await render(<PayerSheet visible state={state} ctx={ctx} people={people} onDone={onDone} onClose={() => {}} />);
  const user = userEvent.setup();
  await user.type(screen.getByTestId('payer-amount-b'), '1,5');
  expect(screen.queryByText('All of it is paid.')).toBeNull();
  expect(screen.getByText('Check the amount Balu paid.')).toBeTruthy();
  expect(screen.getByTestId('payer-done')).toBeDisabled();
  await user.press(screen.getByTestId('payer-done'));
  expect(onDone).not.toHaveBeenCalled();
  await user.clear(screen.getByTestId('payer-amount-b'));
  expect(screen.getByTestId('payer-done')).toBeEnabled();
});
