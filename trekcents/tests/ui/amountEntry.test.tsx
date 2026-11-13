// App review 2026-11-12 batch 2 (docs/app-review-2026-11-12): the shared Amount/FieldLabel/SectionLabel, the expense
// sheet's amount on the Text size scale (ui.md #2), Add expense focusing the amount with Scan under it (ux H3), and the
// after-save confirmation with Add another / Done (ux H4).
import { makeApp } from './testApp';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { StyleSheet } from 'react-native';
import { Amount, FieldLabel, SectionLabel } from '../../src/components/ui';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { expenseInput } from '../data/harness';
import { leading, type as fontSize } from '../../src/theme';

// The jest TextInput mock shares one focus() mock across inputs (react-native jest preset).
const inputFocus: jest.Mock = jest.requireActual('@react-native/jest-preset/jest/MockNativeMethods').default.focus;

type HostNode = { props: Record<string, unknown>; parent: HostNode | null };
// The test renderer never "shows" a Modal, so the test calls the Sheet's onShow itself (as designReviewDr6 does).
function showModalAbove(target: unknown): void {
  let node = target as HostNode | null;
  while (node && !('onRequestClose' in node.props)) node = node.parent;
  const onShow = node?.props.onShow;
  if (typeof onShow !== 'function') throw new Error('no Modal with onShow above this element');
  onShow();
}

describe('Amount, FieldLabel, SectionLabel', () => {
  test('Amount is one tabular line that shrinks to fit', async () => {
    await render(<Amount size="heading" testID="a">₹1,23,456.00</Amount>);
    const a = screen.getByTestId('a');
    expect(a).toHaveTextContent('₹1,23,456.00');
    expect(a.props.numberOfLines).toBe(1);
    expect(a.props.adjustsFontSizeToFit).toBe(true);
    expect(StyleSheet.flatten(a.props.style).fontVariant).toEqual(['tabular-nums']);
  });

  test('a hidden Amount shows bullets and is read as "Amounts hidden"', async () => {
    await render(<Amount hidden testID="a">₹840.00</Amount>);
    const a = screen.getByTestId('a');
    expect(a).not.toHaveTextContent(/840/);
    expect(screen.getByLabelText('Amounts hidden')).toBe(a);
  });

  test('SectionLabel is a header; FieldLabel is not', async () => {
    await render(<><SectionLabel>By group</SectionLabel><FieldLabel>Who paid</FieldLabel></>);
    expect(screen.getByRole('header', { name: 'By group' })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Who paid' })).not.toBeOnTheScreen();
  });
});

test('the expense sheet amount uses the Text size scale, not a fixed 24', async () => {
  const h = await makeApp();
  await h.app.repo.addExpense('u1', expenseInput('e1', 1000, { description: 'Dinner' }), 'op1');
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByRole('button', { name: /^Dinner, ₹10\.00/ }));
  const amount = await screen.findByTestId('expense-amount');
  expect(amount).toHaveTextContent('₹10.00');
  const style = StyleSheet.flatten(amount.props.style);
  expect(style.fontSize).toBe(fontSize.heading);
  expect(style.lineHeight).toBe(leading.heading);
  expect(style.fontVariant).toEqual(['tabular-nums']);
  expect(amount.props.numberOfLines).toBe(1);
});

describe('Add expense', () => {
  test('focuses the amount once the sheet is up, with Scan bill straight under it', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    const amount = await screen.findByLabelText('Amount (INR)');
    inputFocus.mockClear();
    await act(async () => showModalAbove(amount));
    expect(inputFocus).toHaveBeenCalledTimes(1);

    // Scan bill comes before the description and payer fields it would sit below.
    type Json = { props?: { testID?: unknown }; children?: unknown[] | null };
    const ids: unknown[] = [];
    const walk = (n: unknown) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(walk);
      ids.push((n as Json).props?.testID);
      (n as Json).children?.forEach(walk);
    };
    walk(screen.toJSON());
    const at = (id: string) => ids.indexOf(id);
    expect(at('entry-amount')).toBeGreaterThan(-1);
    expect(at('entry-amount')).toBeLessThan(at('entry-scan'));
    expect(at('entry-scan')).toBeLessThan(at('entry-description'));
  });

  test('after a save: a short confirmation, Add another focuses the amount, Done closes', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    await user.type(await screen.findByLabelText('Amount (INR)'), '840');
    await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByTestId('entry-save'));

    const saved = await screen.findByTestId('entry-saved');
    expect(saved).toHaveTextContent('✓ Added “Dinner”, ₹840.00.');
    expect(saved).not.toHaveTextContent(/uploads when you're online/);
    expect(screen.queryByTestId('entry-save')).not.toBeOnTheScreen();

    inputFocus.mockClear();
    await user.press(screen.getByTestId('entry-add-another'));
    expect(inputFocus).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('entry-saved')).not.toBeOnTheScreen();
    expect(screen.getByTestId('entry-save')).toBeOnTheScreen();

    await user.type(screen.getByLabelText('Amount (INR)'), '120');
    await user.type(screen.getByLabelText('What was it for?'), 'Tea');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByTestId('entry-save'));
    await screen.findByTestId('entry-saved');
    await user.press(screen.getByTestId('entry-done'));
    expect(screen.queryByTestId('entry-sheet')).not.toBeOnTheScreen();
    expect(await h.app.repo.listExpenses('u1', 'g1')).toHaveLength(2);
  });

  test('says it uploads when online only when the group cannot reach the server', async () => {
    const h = await makeApp();
    h.app.feedHealth.failed('g1');
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('open-entry'));
    await user.type(await screen.findByLabelText('Amount (INR)'), '840');
    await user.type(screen.getByLabelText('What was it for?'), 'Dinner');
    await user.press(screen.getByRole('button', { name: 'A' }));
    await user.press(screen.getByTestId('entry-save'));
    expect(await screen.findByTestId('entry-saved')).toHaveTextContent(/Saved on this phone; it uploads when you're online\./);
  });
});
