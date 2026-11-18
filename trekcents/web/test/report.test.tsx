import axe from 'axe-core';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Participant } from '../../src/domain/allocate';
import { formatMoney } from '../../src/domain/money';
import type { ReportExpense } from '../../src/domain/report';
import { setLanguage } from '../src/i18n';
import { GroupReport } from '../src/routes/GroupReport';

beforeEach(() => setLanguage('en'));
afterEach(cleanup);

const person = (id: string): Participant => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' });
const people = [person('a'), person('b'), person('c')];
// Dinner (A, ₹90) split three ways; a cab (B, ₹40) only between A and B.
const expenses: ReportExpense[] = [
  { expenseId: 'e1', expenseDate: '2026-10-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 9000, categoryId: 'food', description: 'Dinner' },
  { expenseId: 'e2', expenseDate: '2026-10-02', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'], convertedGroupAmountMinor: 4000, categoryId: 'travel', description: 'Cab' },
];
const labels: Record<string, string> = { food: 'Food', travel: 'Travel' };

function show(list: ReportExpense[] = expenses) {
  const user = userEvent.setup();
  const view = render(
    <GroupReport participants={people} expenses={list} accountingStartDate="2026-10-01" money={(m) => formatMoney(m, 'INR')} category={(id) => labels[id] ?? id} />,
  );
  return { user, view };
}

describe('web group report', () => {
  it('a recorded payment shows in a Payments column and list, so each row adds up', async () => {
    // C pays A back ₹30: C is settled (0 − 30 + 30), A gets ₹10 (90 − 50 − 30).
    const { user } = show([...expenses, { expenseId: 'e3', expenseDate: '2026-10-03', payerParticipantId: 'c', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], convertedGroupAmountMinor: 3000, categoryId: 'settlement', description: 'Repayment' }]);
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'NamePaidSharePaymentsBalance',
      'B₹40.00₹50.00–Pay ₹10.00',
      'C₹0.00₹30.00Payments sent ₹30.00Settled',
      'A₹90.00₹50.00Payments received ₹30.00Get ₹10.00',
    ]);
    expect(screen.getByTestId('payment-e3')).toHaveTextContent('2026-10-03 · C paid A: ₹30.00');
    expect(screen.getByText('Payments between members. They are already counted in each balance.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'A' }));
    expect(screen.getByText('Already received')).toBeInTheDocument();
  });

  it('summary: per-person table most-owing first, callout with who was not charged', async () => {
    const { view } = show();
    expect(screen.getByTestId('report-total')).toHaveTextContent('₹130.00');
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      'C₹0.00₹30.00Pay ₹30.00',
      'B₹40.00₹50.00Pay ₹10.00',
      'A₹90.00₹50.00Get ₹40.00',
    ]);
    const callout = screen.getByTestId('callout-e2');
    expect(callout).toHaveTextContent('Shared by A, B · ₹20.00 each');
    expect(callout).toHaveTextContent('Not charged: C');
    expect(screen.getByText('Everything else (1 expense) was split equally among everyone.')).toBeInTheDocument();
    expect(screen.getByText('Paid nothing: C')).toBeInTheDocument();
    expect((await axe.run(view.container)).violations).toEqual([]);
  });

  it('opens a person, then one of their expenses, and steps back one level at a time', async () => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'B' }));
    expect(screen.getByRole('heading', { name: 'How it adds up' })).toBeInTheDocument();
    expect(screen.getByText('Pay ₹10.00')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /^Cab/ })[0]);
    expect(screen.getByRole('heading', { name: 'Cab' })).toBeInTheDocument();
    expect(screen.getByText('Not charged: C')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'How it adds up' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('charts: each chart has buttons in words that open the matching expenses', async () => {
    const { user, view } = show();
    await user.click(screen.getByRole('button', { name: 'Charts' }));
    expect((await axe.run(view.container)).violations).toEqual([]);
    await user.click(screen.getByRole('button', { name: /Travel.*₹40\.00 · 31%/ }));
    expect(screen.getByRole('heading', { name: 'Travel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Cab/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Dinner/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: /2026-10-01/ }));
    expect(screen.getByRole('button', { name: /^Dinner/ })).toBeInTheDocument();
  });

  it('by person and expenses: chips and the category filter', async () => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'By person' }));
    expect(screen.getByRole('heading', { name: 'Expenses A paid' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'C' }));
    expect(screen.getByText('Paid nothing: C')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Expenses' }));
    expect(screen.getByRole('button', { name: /^Cab.*2 people/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Food' }));
    expect(screen.queryByRole('button', { name: /^Cab/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Food' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('is translated', () => {
    setLanguage('hi');
    show();
    expect(screen.getByRole('heading', { name: 'समूह रिपोर्ट' })).toBeInTheDocument();
  });
});
