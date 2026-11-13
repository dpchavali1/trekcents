// Home redesign 2026-11-12 (docs/home-redesign-2026-11-12/): the cross-group summary, hide amounts, and the
// group card's one-line amount.
import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import type { HomeGroupCard } from '../../src/data/groups';
import { GroupCard, HIDDEN_AMOUNT } from '../../src/features/groups/GroupCard';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { summarizePositions } from '../../src/features/groups/homePosition';
import { readHideAmounts } from '../../src/features/groups/hideAmounts';

const card = (more: Partial<HomeGroupCard>): HomeGroupCard => ({
  groupId: 'g', name: 'Trip', currencyCode: 'INR', role: 'editor', revoked: false, archived: false, pinned: false, addedAt: 0, peopleCount: 3,
  totalMinor: 900000, latest: null, myBalanceMinor: null, settlement: null, pendingCount: 0, attentionCount: 0, ...more,
});
const owed = (groupId: string, minor: number, more: Partial<HomeGroupCard> = {}) =>
  card({ groupId, myBalanceMinor: minor, settlement: minor > 0 ? { toPay: 0, toReceive: 1 } : { toPay: 1, toReceive: 0 }, ...more });

describe('summarizePositions', () => {
  test('owed and owe stay separate per currency and are never added across currencies', () => {
    const s = summarizePositions([owed('a', 5000), owed('b', 2500), owed('c', -1200), owed('d', 9000, { currencyCode: 'USD' })]);
    expect(s).toEqual([
      { currencyCode: 'USD', owedMinor: 9000, owedGroups: 1, oweMinor: 0, oweGroups: 0 },
      { currencyCode: 'INR', owedMinor: 7500, owedGroups: 2, oweMinor: 1200, oweGroups: 1 },
    ]);
  });

  test('leaves out sample, archived, removed and unlinked groups, and settled currencies', () => {
    expect(summarizePositions([
      owed('sample-abc', 5000), owed('x', 5000, { archived: true }), owed('y', 5000, { revoked: true }),
      card({ groupId: 'z' }), owed('s', 0, { currencyCode: 'EUR', settlement: { toPay: 0, toReceive: 0 } }),
    ])).toEqual([]);
  });
});

describe('group card', () => {
  test('the words and the amount are separate lines, so the amount stays on one line', async () => {
    const h = await makeApp();
    await render(<GroupCard card={owed('gx', 70776)} today="2026-11-12" onOpen={() => undefined} onOptions={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.getByText('You get back')).toBeOnTheScreen();
    const amount = screen.getByTestId('group-amount-gx');
    expect(amount).toHaveTextContent(/707\.76$/);
    expect(amount.props.numberOfLines).toBe(1);
    h.db.kill();
  });

  test('hidden amounts are hidden from screen readers too', async () => {
    const h = await makeApp();
    await render(<GroupCard card={owed('gx', 70776)} hideAmounts today="2026-11-12" onOpen={() => undefined} onOptions={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.getByTestId('group-amount-gx')).toHaveTextContent(HIDDEN_AMOUNT);
    const label: string = screen.getByTestId('group-card-gx').props.accessibilityLabel;
    expect(label).not.toMatch(/707|9,000/);
    expect(label).toMatch(/Amounts hidden/);
    h.db.kill();
  });
});

describe('Home', () => {
  test('shows the summary, and Hide amounts hides it and the cards and is remembered on this phone', async () => {
    await AsyncStorage.clear();
    const h = await makeApp();
    const user = userEvent.setup();
    const first = await render(<HomeScreen />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('home-summary')).toBeOnTheScreen();
    await user.press(screen.getByTestId('home-hide-amounts'));
    expect(screen.getAllByText(HIDDEN_AMOUNT).length).toBeGreaterThan(0);
    expect(await readHideAmounts()).toBe(true);
    await first.unmount();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await screen.findByTestId('home-summary');
    expect((await screen.findAllByText(HIDDEN_AMOUNT)).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Show amounts' })).toBeOnTheScreen();
    h.db.kill();
  });
});
