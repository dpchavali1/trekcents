// UX phase 2 (docs/UX_REFRESH_PLAN.md): one Add expense action with one visible destination, and group cards that
// lead with your own position.
import { makeApp } from './testApp';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { StyleSheet } from 'react-native';
import { light, type } from '../../src/theme';
import { writeRecentGroup } from '../../src/share/state';
import type { HomeGroupCard } from '../../src/data/groups';
import { GroupCard, initial } from '../../src/features/groups/GroupCard';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';

const card = (over: Partial<HomeGroupCard> = {}): HomeGroupCard => ({
  groupId: 'gx', name: 'goa trip', currencyCode: 'INR', role: 'editor', revoked: false, archived: false, pinned: false, addedAt: 0,
  peopleCount: 3, totalMinor: 900000, latest: null, myBalanceMinor: -150000, settlement: { toPay: 1, toReceive: 0 },
  pendingCount: 0, attentionCount: 0, ...over,
});

beforeEach(() => (router.push as jest.Mock).mockClear());

describe('group card', () => {
  test('your position is the hero and the group total supports it', async () => {
    const h = await makeApp();
    await render(<GroupCard card={card()} today="2026-11-06" onOpen={() => undefined} onOptions={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.getByTestId('group-position-gx')).toHaveTextContent(/^You owe .*1,500\.00/);
    expect(screen.getByTestId('group-total-gx')).toHaveTextContent(/^Total .*9,000\.00$/);
    expect(screen.getByTestId('group-initial-gx', { includeHiddenElements: true })).toHaveTextContent('G');
    h.db.kill();
  });

  test('with no position of your own, the total is shown but stays secondary (never title-size)', async () => {
    const h = await makeApp();
    await render(<GroupCard card={card({ myBalanceMinor: null, settlement: null })} today="2026-11-06" onOpen={() => undefined} onOptions={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.queryByTestId('group-position-gx')).not.toBeOnTheScreen();
    const total = screen.getByTestId('group-total-gx');
    expect(total).toHaveTextContent(/9,000\.00$/);
    const style = StyleSheet.flatten(total.props.style);
    expect(style.fontSize).toBe(type.subheading);
    expect(style.color).toBe(light.ink2);
    h.db.kill();
  });

  test('initial keeps an emoji whole and survives an empty name', () => {
    expect(initial('  émile')).toBe('É');
    expect(initial('😀 trip')).toBe('😀');
    expect(initial('')).toBe('?');
  });
});

describe('Home: Add expense', () => {
  test('one group: the destination is named, and Enter manually opens Add expense there', async () => {
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('capture'));
    expect(screen.getByTestId('capture-dest')).toHaveTextContent(/^Adds to /);
    await user.press(screen.getByTestId('capture-manual'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/group/[id]', params: { id: 'g1', add: '1' } });
    h.db.kill();
  });

  test('the group opened by Enter manually starts on the Add expense card; a plain open does not', async () => {
    const h = await makeApp();
    await render(<GroupScreen groupId="g1" startAdd />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('entry-sheet')).toBeOnTheScreen();
    h.db.kill();
  });

  test('a plain group open does not start on the Add expense card', async () => {
    const h = await makeApp();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await screen.findByTestId('back');
    expect(screen.queryByTestId('entry-sheet')).not.toBeOnTheScreen();
    h.db.kill();
  });

  const addSecondGroup = async (h: Awaited<ReturnType<typeof makeApp>>) => {
    await h.app.repo.upsertServerGroup('g2', {
      schemaVersion: 2, name: 'Trip g2', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata',
      accountingStartDate: '2026-01-01', createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1',
    });
    await h.app.groups.upsertMembership('u1', 'g2', 'editor', false);
  };

  test('several groups and none used yet: nothing is preselected and Scan waits for a pick', async () => {
    await AsyncStorage.clear();
    const h = await makeApp();
    await addSecondGroup(h);
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('capture'));
    expect(['g1', 'g2'].filter((id) => screen.getByTestId(`capture-dest-${id}`).props.accessibilityState?.selected)).toEqual([]);
    expect(screen.getByTestId('capture-scan').props.accessibilityState?.disabled).toBe(true);
    await user.press(screen.getByTestId('capture-scan'));
    expect(router.push).not.toHaveBeenCalled();
    await user.press(screen.getByTestId('capture-dest-g2'));
    expect(screen.getByTestId('capture-scan')).toHaveTextContent('Scan bill into Trip g2');
    await user.press(screen.getByTestId('capture-scan'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/group/[id]', params: { id: 'g2', scan: '1' } });
    h.db.kill();
  });

  test('several groups: the last-used group is preselected and named; a picked group is used by Scan bill and Enter manually', async () => {
    await AsyncStorage.clear();
    await writeRecentGroup('u1', 'g2');
    const h = await makeApp();
    await addSecondGroup(h);
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('capture'));
    expect(await screen.findByText('Scan bill into Trip g2')).toBeOnTheScreen();
    expect(screen.getByTestId('capture-dest-g2').props.accessibilityState?.selected).toBe(true);
    await user.press(screen.getByTestId('capture-dest-g1'));
    expect(screen.getByTestId('capture-dest-g1').props.accessibilityState?.selected).toBe(true);
    await user.press(screen.getByTestId('capture-scan'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/group/[id]', params: { id: 'g1', scan: '1' } });
    await user.press(screen.getByTestId('capture'));
    await user.press(screen.getByTestId('capture-manual'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/group/[id]', params: { id: 'g1', add: '1' } });
    h.db.kill();
  });
});
