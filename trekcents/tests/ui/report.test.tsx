import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import type { ParticipantDoc } from '../../src/domain/schema';

// A, B, C. Dinner (A, ₹90) split three ways; a cab (B, ₹40) only between A and B.
async function openReport(more?: (repo: Awaited<ReturnType<typeof makeApp>>['app']['repo']) => Promise<unknown>) {
  const h = await makeApp({ role: 'owner' });
  const c: ParticipantDoc = {
    participantId: 'c', displayName: 'C', effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE',
    addedAt: 0, addedByUid: 'u1', isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1',
  };
  await h.app.repo.upsertServerParticipant('g1', c);
  await h.app.repo.addExpense('u1', expenseInput('e1', 9000, { description: 'Dinner', expenseDate: '2026-10-01' }), 'op1');
  await h.app.repo.addExpense('u1', expenseInput('e2', 4000, {
    description: 'Cab', expenseDate: '2026-10-02', payerParticipantId: 'b', categoryId: 'travel',
    splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'],
  }), 'op2');
  await more?.(h.app.repo);
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('group-more')); // reports live in the More sheet, out of the everyday path
  await user.press(await screen.findByTestId('open-report'));
  return { user, sheet: () => within(screen.getByTestId('report')) };
}

test('Summary: total, people most-owing first, who pays whom and the partial-split callout', async () => {
  const { user, sheet } = await openReport();
  expect(sheet().getByTestId('report-total')).toHaveTextContent('₹130.00');
  const rows = ['c', 'b', 'a'].map((id) => sheet().getByTestId(`report-person-${id}`));
  expect(rows[0]).toHaveTextContent(/Pay ₹30\.00/);
  expect(rows[1]).toHaveTextContent(/Pay ₹10\.00/);
  expect(rows[2]).toHaveTextContent(/Get ₹40\.00/);
  expect(sheet().getByText('C pays A')).toBeOnTheScreen();

  const callout = sheet().getByTestId('report-callout-e2');
  expect(callout).toHaveTextContent(/Shared by A, B · ₹20\.00 each/);
  expect(callout).toHaveTextContent(/Not charged: C/);
  expect(sheet().getByText('Everything else (1 expense) was split equally among everyone.')).toBeOnTheScreen();
  expect(sheet().getByText(/A paid the most: ₹90\.00 \(69%/)).toBeOnTheScreen();
  expect(sheet().getByText('Paid nothing: C')).toBeOnTheScreen();

  await user.press(callout);
  expect(sheet().getByLabelText('A, ₹20.00')).toBeOnTheScreen();
  expect(sheet().getByText('Not charged: C')).toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-back'));
  expect(sheet().getByTestId('report-total')).toBeOnTheScreen();
});

test('a recorded payment shows on both people and in a Payments list, so each line adds up', async () => {
  // C pays A back ₹30: C is settled (0 − 30 + 30), A gets ₹10 (90 − 50 − 30).
  const { user, sheet } = await openReport((repo) => repo.addExpense('u1', expenseInput('e3', 3000, {
    expenseDate: '2026-10-03', payerParticipantId: 'c', categoryId: 'settlement',
    splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'],
  }), 'op3'));
  expect(sheet().getByTestId('report-person-c')).toHaveTextContent(/Paid ₹0\.00 · Share ₹30\.00 · Payments sent ₹30\.00/);
  expect(sheet().getByTestId('report-person-c')).toHaveTextContent(/Settled/);
  expect(sheet().getByTestId('report-person-a')).toHaveTextContent(/Paid ₹90\.00 · Share ₹50\.00 · Payments received ₹30\.00/);
  expect(sheet().getByTestId('report-person-a')).toHaveTextContent(/Get ₹10\.00/);
  expect(sheet().getByTestId('report-person-b')).not.toHaveTextContent(/Payments/);
  expect(sheet().getByText('Payments between members. They are already counted in each balance.')).toBeOnTheScreen();
  expect(sheet().getByTestId('report-payment-e3')).toHaveTextContent(/C paid A/);
  expect(sheet().getByTestId('report-payment-e3')).toHaveTextContent(/₹30\.00/);
  await user.press(sheet().getByTestId('report-person-a'));
  expect(sheet().getByLabelText('Already received, ₹30.00')).toBeOnTheScreen();
});

test('Summary without payments has no Payments list', async () => {
  const { sheet } = await openReport();
  expect(sheet().queryByText('Payments')).toBeNull();
});

test('Person detail explains share − paid and lists their shares', async () => {
  const { user, sheet } = await openReport();
  await user.press(sheet().getByTestId('report-person-b'));
  expect(sheet().getByLabelText('Share, ₹50.00')).toBeOnTheScreen();
  expect(sheet().getByLabelText('Paid, ₹40.00')).toBeOnTheScreen();
  expect(sheet().getByText('Pay ₹10.00')).toBeOnTheScreen();
  expect(sheet().getByTestId('report-share-e1')).toHaveTextContent(/₹30\.00/);
  // Into an expense and back again, one level at a time.
  await user.press(sheet().getByTestId('report-share-e2'));
  expect(sheet().getByText('Cab')).toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-back'));
  expect(sheet().getByText('How it adds up')).toBeOnTheScreen();
});

test('By person: chips sorted by paid, each with the expenses they paid', async () => {
  const { user, sheet } = await openReport();
  await user.press(sheet().getByTestId('report-section-people'));
  expect(sheet().getByText('Expenses A paid')).toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-chip-b'));
  expect(sheet().getByTestId('report-expense-e2')).toBeOnTheScreen();
  expect(sheet().queryByTestId('report-expense-e1')).not.toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-chip-c'));
  expect(sheet().getByText('Paid nothing: C')).toBeOnTheScreen();
});

test('Charts: every chart has tappable text rows that open the matching expenses', async () => {
  const { user, sheet } = await openReport();
  await user.press(sheet().getByTestId('report-section-charts'));
  await user.press(sheet().getByLabelText(/^Travel, ₹40\.00 · 31%$/));
  expect(sheet().getByTestId('report-expense-e2')).toBeOnTheScreen();
  expect(sheet().queryByTestId('report-expense-e1')).not.toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-back'));
  await user.press(sheet().getByLabelText('C, Paid ₹0.00, Share ₹30.00'));
  expect(sheet().getByText('How it adds up')).toBeOnTheScreen();
  await user.press(sheet().getByTestId('report-back'));
  await user.press(sheet().getByTestId('report-days-2026-10-01'));
  expect(sheet().getByTestId('report-expense-e1')).toBeOnTheScreen();
});

test('Expenses: category filter and the people chip on partial splits', async () => {
  const { user, sheet } = await openReport();
  await user.press(sheet().getByTestId('report-section-expenses'));
  expect(sheet().getByTestId('report-expense-e2')).toHaveTextContent(/2 people/);
  expect(sheet().getByTestId('report-expense-e1')).not.toHaveTextContent(/people/);
  await user.press(sheet().getByTestId('report-filter-food'));
  expect(sheet().queryByTestId('report-expense-e2')).not.toBeOnTheScreen();
  expect(sheet().getByTestId('report-expense-e1')).toBeOnTheScreen();
});
