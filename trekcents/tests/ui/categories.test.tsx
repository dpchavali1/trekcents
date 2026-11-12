import { makeApp } from './testApp';
import React from 'react';
import { render, screen, userEvent, waitFor, fireEvent } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { expenseInput } from '../data/harness';
import { classify } from '../../src/domain/categories';
import { createOutboxSend } from '../../src/data/expenseTransport';
import { syncPass } from '../../src/data/sync';

async function open(setup?: (h: Awaited<ReturnType<typeof makeApp>>) => Promise<void>) {
  const h = await makeApp(); await setup?.(h); const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper }); await user.press(await screen.findByTestId('open-entry')); await screen.findByLabelText('Amount (INR)');
  return { h, user };
}
const category = { categoryId: 'passport', label: 'Passport photos', isBuiltIn: false, createdByUid: 'u1', revision: 1, updatedAt: 1, updatedByUid: 'u1' };

test('AT-015: unmatched description creates a custom category, saves an expense and appears in quick picks and dashboard', async () => {
  const { h, user } = await open();
  await user.type(screen.getByLabelText('What was it for?'), 'Passport photos');
  await user.press(screen.getByTestId('category-create'));
  await waitFor(async () => expect((await h.app.repo.categoryContext('u1', 'g1')).categories.some((c) => c.label === 'Passport photos')).toBe(true));
  await user.type(screen.getByLabelText('Amount (INR)'), '125.50');
  await user.press(screen.getByRole('button', { name: 'A' }));
  await user.press(screen.getByTestId('entry-save'));
  await screen.findByText(/Added “Passport photos”/);
  const [view] = await h.app.repo.listExpenses('u1', 'g1');
  const id = (await h.app.repo.categoryContext('u1', 'g1')).categories.find((c) => c.label === 'Passport photos')!.categoryId;
  expect(view.expense).toMatchObject({ categoryId: id, convertedGroupAmountMinor: 12550 });
  expect(screen.getByTestId('entry-pick-Passport photos')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: /Where it went/ }));
  expect((await screen.findAllByText('Passport photos')).length).toBeGreaterThanOrEqual(2);
});

test('Keep in Other suppresses the suggestion in this trip, persists locally and can be cleared after confirmation', async () => {
  const { h, user } = await open();
  await user.type(screen.getByLabelText('What was it for?'), 'Passport photos');
  await user.press(screen.getByTestId('category-keep-other'));
  await waitFor(() => expect(screen.queryByTestId('category-suggestion')).not.toBeOnTheScreen());
  expect(classify('Passport photos', await h.app.repo.categoryContext('u1', 'g1'))).toMatchObject({ categoryId: 'other', source: 'OVERRIDE' });
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('manage-categories-open'));
  await user.press(screen.getByRole('button', { name: 'Clear remembered choice' }));
  const before = await h.app.repo.pendingOperationCount('u1');
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(await h.app.repo.pendingOperationCount('u1')).toBe(before);
  await user.press(screen.getByRole('button', { name: 'Clear remembered choice' }));
  await user.press(screen.getByRole('button', { name: 'Clear choice' }));
  await waitFor(async () => expect((await h.app.repo.categoryContext('u1', 'g1')).overrides).toEqual([]));
  await user.press(screen.getByTestId('manage-categories-close'));
  expect(await screen.findByTestId('category-suggestion')).toBeOnTheScreen();
});

test('manual pick remembers only after confirmation; declining still assigns this expense', async () => {
  const { h, user } = await open();
  await user.type(screen.getByLabelText('What was it for?'), 'Cab');
  await user.press(screen.getByTestId('entry-options'));
  await user.press(screen.getByTestId('entry-category'));
  await user.press(screen.getByTestId('category-sheet-gifts'));
  expect(screen.getByTestId('remember-category')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Just this expense' }));
  expect((await h.app.repo.categoryContext('u1', 'g1')).overrides).toEqual([]);
  await user.press(screen.getByTestId('entry-category'));
  await user.press(screen.getByTestId('category-sheet-gifts'));
  await user.press(screen.getByRole('button', { name: 'Remember for this group' }));
  await waitFor(async () => expect(classify('Cab', await h.app.repo.categoryContext('u1', 'g1')).categoryId).toBe('gifts'));
});

test('AT-016/036: rename and archive cancel cleanly; archive preserves money and balances', async () => {
  const { h, user } = await open(async (x) => {
    await x.app.repo.upsertServerCategory('g1', category);
    await x.app.repo.addExpense('u1', expenseInput('e', 12345, { categoryId: 'passport', description: 'Passport photos' }), 'e-op');
  });
  const before = (await h.app.repo.groupDashboard('u1', 'g1')).summary;
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('manage-categories-open'));
  await user.press(screen.getByTestId('category-passport-rename'));
  await user.clear(screen.getByTestId('category-passport-name'));
  await user.type(screen.getByTestId('category-passport-name'), 'Visa photos');
  await user.press(screen.getByRole('button', { name: 'Cancel rename' }));
  expect((await h.app.repo.categoryContext('u1', 'g1')).categories.find((c) => c.categoryId === 'passport')?.label).toBe('Passport photos');
  await user.press(screen.getByTestId('category-passport-rename'));
  await user.clear(screen.getByTestId('category-passport-name'));
  await user.type(screen.getByTestId('category-passport-name'), 'Visa photos');
  await user.press(screen.getByRole('button', { name: 'Save category name' }));
  await screen.findByText('Visa photos');
  await user.press(screen.getByTestId('category-passport-archive'));
  expect(screen.getByTestId('category-confirm')).toHaveTextContent(/1 saved expenses move to Other/);
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect((await h.app.repo.listExpenses('u1', 'g1'))[0].expense.categoryId).toBe('passport');
  await user.press(screen.getByTestId('category-passport-archive'));
  let modal = screen.getByTestId('category-confirm');
  while (modal.type !== 'Modal' && modal.parent) modal = modal.parent;
  expect(modal.type).toBe('Modal');
  await fireEvent(modal, 'requestClose');
  expect((await h.app.repo.listExpenses('u1', 'g1'))[0].expense.categoryId).toBe('passport');
  await user.press(screen.getByTestId('category-passport-archive'));
  await user.press(screen.getByRole('button', { name: 'Archive category' }));
  await screen.findByText('Visa photos (archived)');
  expect((await h.app.repo.listExpenses('u1', 'g1'))[0].expense).toMatchObject({ categoryId: 'other', convertedGroupAmountMinor: 12345 });
  expect((await h.app.repo.groupDashboard('u1', 'g1')).summary.people).toEqual(before.people);
});

test('duplicate names stay inline with the draft; refused changes can be discarded only after confirmation', async () => {
  const { h, user } = await open();
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('manage-categories-open'));
  await user.type(screen.getByTestId('new-category-name'), 'Other');
  await user.press(screen.getByRole('button', { name: 'Create category' }));
  expect(await screen.findByText(/A category with that name already exists/)).toBeOnTheScreen();
  expect(screen.getByTestId('new-category-name')).toHaveDisplayValue('Other');
  expect(await h.app.repo.pendingOperationCount('u1')).toBe(0);
  await user.clear(screen.getByTestId('new-category-name'));
  await user.type(screen.getByTestId('new-category-name'), 'Passport photos');
  await user.press(screen.getByRole('button', { name: 'Create category' }));
  await screen.findByText('Passport photos');
  await syncPass(h.db, { uid: 'u1', now: h.app.deps.now, random: () => 0, send: createOutboxSend(async () => { throw { details: { code: 'CATEGORY_DUPLICATE' } }; }) });
  // Re-render from the same repository, as the provider does after a sync pass.
  await user.press(screen.getByTestId('manage-categories-close'));
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('manage-categories-open'));
  // Changing sheets doesn't itself refresh the data; trigger another live read.
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  await screen.findByLabelText('Amount (INR)');
  await user.press(screen.getByTestId('group-more')); await user.press(screen.getByTestId('manage-categories-open'));
  await user.press(screen.getByRole('button', { name: 'Discard my change' }));
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(await h.app.repo.pendingOperationCount('u1')).toBe(1);
  await user.press(screen.getByRole('button', { name: 'Discard my change' }));
  await user.press(screen.getByRole('button', { name: 'Discard my change' }));
  await waitFor(async () => expect(await h.app.repo.pendingOperationCount('u1')).toBe(0));
});


test('a later trip override does not reclassify a historical expense when only its amount is edited', async () => {
  const { h, user } = await open(async (x) => {
    await x.app.repo.addExpense('u1', expenseInput('old', 10000, { description: 'Cab', categoryId: 'travel', categorySource: 'AUTO' }), 'old-create');
    await x.app.repo.setCategoryOverride('u1', 'g1', 'cab', { categoryId: 'gifts' }, 'remember-new');
  });
  await screen.findByTestId('expense-old');
  await user.press(screen.getByTestId('expense-old'));
  await user.press(screen.getByTestId('expense-edit'));
  await user.clear(screen.getByTestId('edit-amount'));
  await user.type(screen.getByTestId('edit-amount'), '150');
  await user.press(screen.getByTestId('edit-save'));
  await waitFor(async () => expect((await h.app.repo.listExpenses('u1', 'g1'))[0].expense).toMatchObject({ categoryId: 'travel', categorySource: 'AUTO', convertedGroupAmountMinor: 15000 }));
});
