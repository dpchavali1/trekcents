// T10 golden paths on the real Group screen: paid in another currency
// (AT-010/013 UI, rate memory) and split with some people (spec 4.2, 3.3).
import { makeApp } from './testApp';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import type { ParticipantDoc } from '../../src/domain/schema';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

async function open(setup?: (h: Awaited<ReturnType<typeof makeApp>>) => Promise<void>) {
  const h = await makeApp();
  await setup?.(h);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByLabelText('Amount (INR)');
  return { h, user };
}

describe('Paid in another currency', () => {
  test('pick USD by search, type a rate, see the conversion, save the exact amounts; the rate is remembered', async () => {
    const { h, user } = await open();
    await user.press(screen.getByRole('button', { name: 'Paid in another currency ›' }));
    await user.type(screen.getByLabelText('Search currencies'), 'dollar');
    expect(screen.queryByRole('button', { name: /^INR,/ })).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));

    await user.type(screen.getByLabelText('Amount (USD)'), '25');
    await user.type(screen.getByLabelText('Rate: 1 USD = how many INR?'), '83.20');
    expect(screen.getByTestId('entry-conversion')).toHaveTextContent('USD 25.00 × 83.2 = INR 2,080.00');
    await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: '+ Add expense' }));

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
    await user.press(screen.getByRole('button', { name: 'Paid in another currency ›' }));
    await user.press(screen.getByRole('button', { name: 'USD, US Dollar' }));
    expect(screen.getByLabelText('Rate: 1 USD = how many INR?')).toHaveDisplayValue('83.2');
  });

  test('AT-013 UI: a bad rate is explained inline, the draft is kept and nothing is saved', async () => {
    const { h, user } = await open();
    await user.press(screen.getByRole('button', { name: 'Paid in another currency ›' }));
    await user.press(screen.getByRole('button', { name: 'EUR, Euro' }));
    await user.type(screen.getByLabelText('Amount (EUR)'), '10');
    await user.type(screen.getByLabelText('Rate: 1 EUR = how many INR?'), '9O');
    await user.type(screen.getByLabelText('What was it for?'), 'Tea');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByRole('button', { name: '+ Add expense' }));

    expect(screen.getByText(/Type the rate as a number, like 83\.2\. Your entry is kept\./)).toBeOnTheScreen();
    expect(screen.getByLabelText('Rate: 1 EUR = how many INR?')).toHaveDisplayValue('9O');
    expect(screen.getByLabelText('Amount (EUR)')).toHaveDisplayValue('10');
    expect(await h.app.repo.pendingOperationCount('u1')).toBe(0);
  });
});

describe('Split with some people', () => {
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
    await user.press(screen.getByRole('button', { name: '+ Add expense' }));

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
    await user.press(screen.getByRole('button', { name: '+ Add expense' }));

    await screen.findByText(/Added “Gift”/);
    const [view] = await h.app.repo.listExpenses('u1', 'g1');
    expect(view.expense.explicitParticipantIds).toEqual(['c']);
  });
});
