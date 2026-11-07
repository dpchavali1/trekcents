// T10 golden paths on the real Group screen: paid in another currency
// (AT-010/013 UI, rate memory) and split with some people (spec 4.2, 3.3).
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import type { ParticipantDoc } from '../../src/domain/schema';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

async function open(setup?: (h: Awaited<ReturnType<typeof makeApp>>) => Promise<void>) {
  const h = await makeApp();
  await setup?.(h);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  await screen.findByLabelText('Amount (INR)');
  return { h, user };
}

describe('Paid in another currency', () => {
  test('pick USD by search, type a rate, see the conversion, save the exact amounts; the rate is remembered', async () => {
    const { h, user } = await open();
    await user.press(screen.getByRole('button', { name: 'Paid in INR. Change currency' }));
    await user.type(screen.getByLabelText('Search currencies'), 'dollar');
    expect(screen.queryByRole('button', { name: /^INR,/ })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));

    await user.type(screen.getByLabelText('Amount (USD)'), '25');
    await user.type(screen.getByLabelText('Rate: 1 USD = how many INR?'), '83.20');
    expect(screen.getByTestId('entry-conversion')).toHaveTextContent('USD 25.00 × 83.2 = INR 2,080.00');
    await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    expect(await screen.findByText(/Added “Dinner”, ₹2,080\.00/)).toBeOnTheScreen();
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.expense).toMatchObject({
      originalCurrencyCode: 'USD',
      originalAmountMinor: 2500,
      rateToGroupCurrency: '83.2',
      rateSource: 'MANUAL',
      convertedGroupAmountMinor: 208000,
    });
    expect(screen.getByTestId('dashboard-total')).toHaveTextContent('₹2,080.00');

    // Back to INR, then USD again: the last accepted rate is pre-filled.
    await user.press(screen.getByRole('button', { name: 'Use INR' }));
    await user.press(screen.getByRole('button', { name: 'Paid in INR. Change currency' }));
    await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));
    expect(screen.getByLabelText('Rate: 1 USD = how many INR?')).toHaveDisplayValue('83.2');
  });

  test('Flip turns a rate typed the other way round into the stored direction', async () => {
    const { user } = await open();
    await user.press(screen.getByRole('button', { name: 'Paid in INR. Change currency' }));
    await user.press(screen.getByRole('button', { name: 'EUR, Euro' }));
    await user.type(screen.getByLabelText('Rate: 1 EUR = how many INR?'), '0.5');
    await user.press(screen.getByRole('button', { name: 'Flip: I know 1 INR = ? EUR' }));
    expect(screen.getByLabelText('Rate: 1 EUR = how many INR?')).toHaveDisplayValue('2');
  });

  test('AT-013 UI: a bad rate is explained inline, the draft is kept and nothing is saved', async () => {
    const { h, user } = await open();
    await user.press(screen.getByRole('button', { name: 'Paid in INR. Change currency' }));
    await user.press(screen.getByRole('button', { name: 'EUR, Euro' }));
    await user.type(screen.getByLabelText('Amount (EUR)'), '10');
    await user.type(screen.getByLabelText('Rate: 1 EUR = how many INR?'), '9O');
    await user.type(screen.getByLabelText('What was it for?'), 'Tea');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    expect(screen.getByText(/Type the rate as a number, like 0\.012\. Your entry is kept\./)).toBeOnTheScreen();
    expect(screen.getByLabelText('Rate: 1 EUR = how many INR?')).toHaveDisplayValue('9O');
    expect(screen.getByLabelText('Amount (EUR)')).toHaveDisplayValue('10');
    expect(await h.app.repo.pendingOperationCount('u1')).toBe(0);
  });
});

describe('Split with some people', () => {
  test('UX phase 3: each share is previewed under the split once the entry is complete, and follows a change', async () => {
    const { user } = await open();
    await user.type(screen.getByLabelText('Amount (INR)'), '300');
    expect(screen.queryByTestId('entry-split-preview')).not.toBeOnTheScreen();
    await user.type(screen.getByLabelText('What was it for?'), 'Snacks');
    await user.press(screen.getByRole('button', { name: 'B' }));
    expect(screen.getByTestId('entry-split-preview')).toHaveTextContent('Each share: A ₹150.00 · B ₹150.00');

    await user.press(screen.getByRole('button', { name: 'Change split' }));
    await user.press(screen.getByRole('button', { name: 'Only some people' }));
    await user.press(within(screen.getByTestId('split-sheet')).getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByTestId('entry-split-preview')).toHaveTextContent('Each share: A ₹300.00');
  });

  test('only the chosen people share; Close keeps the old split', async () => {
    const { h, user } = await open();
    await user.type(screen.getByLabelText('Amount (INR)'), '300');
    await user.type(screen.getByLabelText('What was it for?'), 'Snacks');
    await user.press(screen.getByRole('button', { name: 'B' }));

    await user.press(screen.getByRole('button', { name: 'Change split' }));
    await user.press(screen.getByRole('button', { name: 'Only some people' }));
    await user.press(within(screen.getByTestId('split-sheet')).getByRole('button', { name: 'A' }));
    await user.press(screen.getByTestId('split-sheet-close'));
    expect(screen.getByText('Everyone sharing on this date')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Change split' }));
    await user.press(screen.getByRole('button', { name: 'Only some people' }));
    await user.press(within(screen.getByTestId('split-sheet')).getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByText('Only A')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    await screen.findByText(/Added “Snacks”/);
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.expense).toMatchObject({ splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], payerParticipantId: 'b' });
    // B paid ₹300 for A alone.
    await user.press(screen.getByRole('button', { name: /Paid \/ Share \/ Balance/ }));
    expect(screen.getByText('Gets back ₹300.00')).toBeOnTheScreen();
  });

  test('someone who joins after the date is included only after "Include them anyway"', async () => {
    const late: ParticipantDoc = {
      participantId: 'c', displayName: 'Chitra', effectiveFromDate: '2099-01-01', joiningPolicy: 'PROSPECTIVE',
      addedAt: 0, addedByUid: 'u1', isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1',
    };
    const { h, user } = await open((x) => x.app.repo.upsertServerParticipant('g1', late));
    await user.type(screen.getByLabelText('Amount (INR)'), '100');
    await user.type(screen.getByLabelText('What was it for?'), 'Gift');
    await user.press(screen.getByRole('button', { name: 'A' }));

    await user.press(screen.getByRole('button', { name: 'Change split' }));
    await user.press(screen.getByRole('button', { name: 'Only some people' }));
    await user.press(screen.getByRole('button', { name: 'Chitra (joins 1 Jan 2099)' }));
    expect(screen.getByText('This cost is before Chitra joined. Include them anyway?')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Include them and save split' }));
    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    await screen.findByText(/Added “Gift”/);
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.expense.explicitParticipantIds).toEqual(['c']);
  });
});

describe('People sheets', () => {
  test('Add person validates and saves an offline participant', async () => {
    const { h, user } = await open();
    await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('add-person-open'));
    await user.press(screen.getByTestId('add-person-save'));
    expect(screen.getByTestId('add-person-name')).toHaveProp('accessibilityHint', 'Enter a name.');
    await user.type(screen.getByTestId('add-person-name'), 'Dev');
    await user.press(screen.getByTestId('add-person-retroactive'));
    await user.press(screen.getByTestId('add-person-save'));
    await screen.findByText(/Added Dev\./);
    expect((await h.app.repo.listParticipants('u1', 'g1')).find((v) => v.participant.displayName === 'Dev')).toMatchObject({ status: 'WAITING', participant: { joiningPolicy: 'RETROACTIVE' } });
  });
  test('rename can be cancelled without saving, then confirmed', async () => {
    const { h, user } = await open();
    await user.press(screen.getByTestId('view-people'));
    await user.press(screen.getByTestId('person-a-rename'));
    await user.clear(screen.getByTestId('person-a-name'));
    await user.type(screen.getByTestId('person-a-name'), 'Asha');
    await user.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(await h.app.repo.pendingOperationCount('u1')).toBe(0);
    await user.press(screen.getByTestId('person-a-rename'));
    await user.clear(screen.getByTestId('person-a-name'));
    await user.type(screen.getByTestId('person-a-name'), 'Asha');
    await user.press(screen.getByTestId('person-a-save'));
    await within(screen.getByTestId('person-a')).findByText('Asha');
    expect((await h.app.repo.listParticipants('u1', 'g1')).find((v) => v.participant.participantId === 'a')).toMatchObject({ participant: { displayName: 'Asha', joiningPolicy: 'RETROACTIVE' }, status: 'WAITING' });
  });
});

 test('AT-036: late-join card previews earlier shares; cancel changes nothing, confirm queues the change', async () => {
  const { h, user } = await open(async (x) => {
    await x.app.repo.upsertServerParticipant('g1', { participantId: 'dev', displayName: 'Dev', effectiveFromDate: '2026-10-04', joiningPolicy: 'PROSPECTIVE', addedAt: 0, addedByUid: 'u1', isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1' });
    await x.app.repo.addExpense('u1', expenseInput('early', 30000), 'early-op');
  });
  const count = await h.app.repo.pendingOperationCount('u1');
  await user.press(screen.getByRole('button', { name: /People who joined later/ }));
  await user.press(screen.getByTestId('late-dev-earlier'));
  expect(screen.getByTestId('share-changes')).toHaveTextContent(/Changes who shares 1 expense/);
  expect(screen.getByTestId('share-changes')).toHaveTextContent(/Share ₹0\.00 → ₹100\.00/);
  await user.press(screen.getByRole('button', { name: 'Keep as it is' }));
  expect(await h.app.repo.pendingOperationCount('u1')).toBe(count);
  expect((await h.app.repo.listParticipants('u1', 'g1')).find((v) => v.participant.participantId === 'dev')?.participant.joiningPolicy).toBe('PROSPECTIVE');
  await user.press(screen.getByTestId('late-dev-earlier'));
  await user.press(screen.getByRole('button', { name: 'Share earlier costs' }));
  await screen.findByText(/Dev now shares costs from the start/);
  expect((await h.app.repo.listParticipants('u1', 'g1')).find((v) => v.participant.participantId === 'dev')).toMatchObject({ status: 'WAITING', participant: { joiningPolicy: 'RETROACTIVE' } });
});
