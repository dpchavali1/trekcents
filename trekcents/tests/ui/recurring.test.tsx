import { makeApp } from './testApp';
// Recurring expenses on the phone (roadmap G4): the template sheet, the due banner, Add through the normal form with
// the occurrence's deterministic id, Skip, Stop and Remove.
import React from 'react';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { todayIn } from '../../src/domain/dates';
import { occurrenceExpenseId } from '../../src/domain/recurrence';
import type { RecurringFields } from '../../src/domain/recurringCommands';

jest.mock('../../src/config/features', () => ({
  ...jest.requireActual('../../src/config/features'),
  isEnabled: (f: string) => f === 'recurringExpenses',
}));

const rent = (more: Partial<RecurringFields> = {}): RecurringFields => ({
  recurringId: 'rent', description: 'Rent', originalAmountMinor: 50000, originalCurrencyCode: 'INR', payerParticipantId: 'a',
  splitMode: 'AUTO_ELIGIBLE', categoryId: 'other', frequency: 'WEEKLY', interval: 1, startDate: '2026-10-01', endDate: null, doneThrough: null,
  ...more,
});

async function open(opts: { role?: 'owner' | 'viewer'; template?: RecurringFields } = {}) {
  const h = await makeApp({ role: opts.role });
  (h.app.deps as unknown as { clock: { t: number } }).clock.t = Date.now(); // the screen's "today" reads the real clock
  if (opts.template) await h.app.repo.addRecurring('u1', 'g1', opts.template, 'seed-op');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  return { h, user, today: todayIn('Asia/Kolkata') };
}
const doc = async (h: Awaited<ReturnType<typeof makeApp>>) => (await h.app.repo.listRecurring('u1', 'g1'))[0];

test('a new recurring expense is created from the template sheet and its first date is offered', async () => {
  const { h, user, today } = await open();
  await user.press(screen.getByTestId('group-more'));
  await user.press(screen.getByTestId('recurring-open'));
  await user.press(await screen.findByTestId('recurring-new'));
  await user.type(await screen.findByTestId('template-amount'), '1200');
  await user.type(screen.getByTestId('template-description'), 'Internet');
  await user.press(screen.getByTestId('template-payer-b'));
  await user.press(screen.getByTestId('template-frequency-YEARLY'));
  await user.press(screen.getByTestId('template-interval-more'));
  expect(screen.getByTestId('template-schedule')).toHaveTextContent('Every 2 years');
  // No foreign currency, several payers or photo on a template.
  expect(screen.queryByTestId('template-currency')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('template-payer-several')).not.toBeOnTheScreen();
  expect(screen.queryByTestId('template-photo')).not.toBeOnTheScreen();
  await user.press(screen.getByTestId('template-save'));
  await waitFor(async () => expect((await doc(h))?.doc).toMatchObject({
    description: 'Internet', originalAmountMinor: 120000, originalCurrencyCode: 'INR', payerParticipantId: 'b', splitMode: 'AUTO_ELIGIBLE',
    frequency: 'YEARLY', interval: 2, startDate: today, endDate: null, doneThrough: null,
  }));
  expect(await screen.findByText('1 recurring expense due')).toBeOnTheScreen();
});

test('Add opens the expense form prefilled for that date and saves it under the occurrence id', async () => {
  const { h, user } = await open({ template: rent() });
  await user.press(await screen.findByTestId('recurring-due'));
  await user.press(await screen.findByTestId('recurring-rent-add-2026-10-01'));
  expect(await screen.findByTestId('entry-amount')).toHaveDisplayValue('500.00');
  expect(screen.getByTestId('entry-description')).toHaveDisplayValue('Rent');
  await user.press(screen.getByTestId('entry-save'));
  await waitFor(async () => expect((await h.app.repo.listExpenses('u1', 'g1')).map((v) => v.expense)).toEqual([
    expect.objectContaining({ expenseId: occurrenceExpenseId('rent', '2026-10-01'), expenseDate: '2026-10-01', originalAmountMinor: 50000, payerParticipantId: 'a', categoryId: 'other' }),
  ]));
  expect(await screen.findByText(/Added “Rent” for/)).toBeOnTheScreen();
  expect((await doc(h)).due[0]).toBe('2026-10-08');
  expect((await doc(h)).doc.doneThrough).toBeNull(); // adding writes no template
});

test('Skip moves past that date; Stop ends after today; Remove archives after confirming', async () => {
  const { h, user, today } = await open({ template: rent() });
  await user.press(await screen.findByTestId('recurring-due'));
  await user.press(await screen.findByTestId('recurring-rent-skip-2026-10-01'));
  await waitFor(async () => expect((await doc(h)).doc.doneThrough).toBe('2026-10-01'));
  expect(screen.queryByTestId('recurring-rent-due-2026-10-01')).not.toBeOnTheScreen();

  await user.press(screen.getByTestId('recurring-rent-stop'));
  await user.press(await screen.findByRole('button', { name: 'Stop repeating' }));
  await waitFor(async () => expect((await doc(h)).doc.endDate).toBe(today));

  await user.press(await screen.findByTestId('recurring-rent-remove'));
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect((await doc(h)).doc.archivedAt).toBeUndefined();
  await user.press(await screen.findByTestId('recurring-rent-remove'));
  await user.press(screen.getByRole('button', { name: 'Remove' }));
  await waitFor(async () => expect(await h.app.repo.listRecurring('u1', 'g1')).toEqual([]));
});

test('a viewer sees templates but no due banner or changes', async () => {
  const { user } = await open({ role: 'viewer' });
  expect(screen.queryByTestId('recurring-due')).not.toBeOnTheScreen();
  await user.press(screen.getByTestId('group-more'));
  await user.press(screen.getByTestId('recurring-open'));
  await screen.findByTestId('recurring-sheet');
  expect(screen.queryByTestId('recurring-new')).not.toBeOnTheScreen();
});

test('a save that committed but reported failure can be retried with changed content and edits that template', async () => {
  const { h, user } = await open();
  const real = h.app.repo.addRecurring.bind(h.app.repo);
  const add = jest.spyOn(h.app.repo, 'addRecurring').mockImplementationOnce(async (...args) => { await real(...args); throw new Error('database is locked'); });
  const update = jest.spyOn(h.app.repo, 'updateRecurring');
  await user.press(screen.getByTestId('group-more'));
  await user.press(screen.getByTestId('recurring-open'));
  await user.press(await screen.findByTestId('recurring-new'));
  await user.type(await screen.findByTestId('template-amount'), '1200');
  await user.type(screen.getByTestId('template-description'), 'Internet');
  await user.press(screen.getByTestId('template-payer-b'));
  await user.press(screen.getByTestId('template-save'));
  await waitFor(async () => expect((await doc(h))?.doc.originalAmountMinor).toBe(120000));
  await user.type(screen.getByTestId('template-amount'), '5');
  await user.press(screen.getByTestId('template-save'));
  await waitFor(async () => expect((await doc(h))?.doc.originalAmountMinor).toBe(1200500));
  // The landed template is edited, under a new operation id for the changed content.
  expect(add).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][3]).not.toBe(add.mock.calls[0][3]);
  expect(await screen.findByText(/Saved “Internet”/)).toBeOnTheScreen();
  expect(await h.app.repo.listRecurring('u1', 'g1')).toHaveLength(1);
});

test('model: equal splits only, Skip never moves back, Stop only once started, next date after skips', () => {
  const { canStop, nextOccurrence, skipThrough, templateFromEntry } = jest.requireActual('../../src/features/recurring/recurringModel') as typeof import('../../src/features/recurring/recurringModel');
  const e = { description: 'Rent', originalAmountMinor: 100, originalCurrencyCode: 'INR', payerParticipantId: 'a', splitMode: 'EXACT', categoryId: 'other', expenseDate: '2026-10-01' } as never;
  expect(templateFromEntry(e, { frequency: 'MONTHLY', interval: 1 }, 'r')).toBeNull();
  expect(skipThrough(rent({ doneThrough: '2026-10-15' }), '2026-10-08').doneThrough).toBe('2026-10-15');
  expect(canStop(rent({ startDate: '2026-11-01' }), '2026-10-20')).toBe(false);
  expect(canStop(rent(), '2026-10-20')).toBe(true);
  expect(nextOccurrence(rent(), '2026-10-20')).toBe('2026-10-22');
  expect(nextOccurrence(rent({ doneThrough: '2026-10-29' }), '2026-10-20')).toBe('2026-11-05');
  expect(nextOccurrence(rent({ endDate: '2026-10-20' }), '2026-10-20')).toBeNull();
});
