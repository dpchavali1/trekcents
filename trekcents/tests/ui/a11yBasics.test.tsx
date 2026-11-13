// App review 2026-11-12 batch 1 (docs/app-review-2026-11-12/accessibility.md 1-3, 6, 7): text size rule, hidden
// amounts for screen readers, announced results, tip action size.
import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { Field } from '../../src/components/ui';
import type { HomeGroupCard } from '../../src/data/groups';
import { markCoachSeen } from '../../src/features/app/coachStore';
import { TipCard } from '../../src/features/app/TipCard';
import { markWhatsNewSeen } from '../../src/features/app/whatsNewStore';
import { GroupCard, HIDDEN_AMOUNT } from '../../src/features/groups/GroupCard';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { HomeSummary } from '../../src/features/groups/HomeSummary';
import { summarizePositions } from '../../src/features/groups/homePosition';
import { todayIn } from '../../src/domain/dates';
import { effectiveFontScale, FONT_SCALES, leading, setFontScale, TOUCH, type as fontSize } from '../../src/theme';

const card = (groupId: string, minor: number): HomeGroupCard => ({
  groupId, name: 'Trip', currencyCode: 'INR', role: 'editor', revoked: false, archived: false, pinned: false, addedAt: 0, peopleCount: 3,
  totalMinor: 900000, latest: null, myBalanceMinor: minor, settlement: minor > 0 ? { toPay: 0, toReceive: 1 } : { toPay: 1, toReceive: 0 },
  pendingCount: 0, attentionCount: 0,
});

describe('text size', () => {
  afterEach(() => setFontScale(1));

  test('the chosen size applies on top of normal or smaller phone text, but never shrinks enlarged phone text', () => {
    expect(effectiveFontScale(0.85, 1)).toBe(0.85);
    expect(effectiveFontScale(0.85, 0.85)).toBe(0.85);
    expect(effectiveFontScale(0.85, 1.3)).toBe(1);
    expect(effectiveFontScale(1.3, 1.3)).toBe(1.3);
    expect(effectiveFontScale(1, 2)).toBe(1);
  });

  test('small text never goes below 14 (line height 19) at any size', () => {
    for (const s of FONT_SCALES) {
      setFontScale(s);
      expect(fontSize.small).toBeGreaterThanOrEqual(14);
      expect(leading.small).toBeGreaterThanOrEqual(19);
    }
    setFontScale(1);
    expect(fontSize.small).toBe(15);
  });
});

describe('hidden amounts for screen readers', () => {
  test('each summary side is one stop, says "Amounts hidden" and has no bullet characters', async () => {
    const h = await makeApp();
    const summary = summarizePositions([card('a', 70776), card('b', -1200)]);
    await render(<HomeSummary summary={summary} hide onToggleHide={() => undefined} />, { wrapper: h.wrapper });
    for (const id of ['home-summary-owed-INR', 'home-summary-owe-INR']) {
      const side = screen.getByTestId(id);
      expect(side.props.accessible).toBe(true);
      expect(side.props.accessibilityLabel).toMatch(/Amounts hidden/);
      expect(side.props.accessibilityLabel).not.toContain('•');
      expect(side.props.accessibilityLabel).not.toMatch(/707|12/);
    }
    h.db.kill();
  });

  test('a shown summary side reads label, amount and groups', async () => {
    const h = await makeApp();
    await render(<HomeSummary summary={summarizePositions([card('a', 70776)])} hide={false} onToggleHide={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.getByTestId('home-summary-owed-INR').props.accessibilityLabel).toMatch(/^You get back, .*707\.76, in 1 group$/);
    h.db.kill();
  });

  test('the group card amount and total carry "Amounts hidden" as their label', async () => {
    const h = await makeApp();
    await render(<GroupCard card={card('gx', 70776)} hideAmounts today="2026-11-12" onOpen={() => undefined} onOptions={() => undefined} />, { wrapper: h.wrapper });
    expect(screen.getByTestId('group-amount-gx')).toHaveTextContent(HIDDEN_AMOUNT);
    expect(screen.getByTestId('group-amount-gx').props.accessibilityLabel).toBe('Amounts hidden');
    expect(screen.getByTestId('group-total-gx').props.accessibilityLabel).toBe('Total Amounts hidden');
    h.db.kill();
  });
});

describe('announcements', () => {
  test('Hide amounts on Home says the new state', async () => {
    await AsyncStorage.clear();
    const spy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const h = await makeApp();
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await screen.findByTestId('home-summary');
    await user.press(screen.getByTestId('home-hide-amounts'));
    expect(spy).toHaveBeenLastCalledWith('Amounts hidden');
    await user.press(screen.getByTestId('home-hide-amounts'));
    expect(spy).toHaveBeenLastCalledWith('Amounts shown');
    spy.mockRestore();
    h.db.kill();
  });

  test('a Field hint is exposed to screen readers', async () => {
    await render(<Field label="Amount" hint="That looks large" testID="amt" />);
    expect(screen.getByLabelText('Amount').props.accessibilityHint).toBe('That looks large');
  });
});

describe('tip action', () => {
  test('"Show me how" is at least 48dp tall', async () => {
    await AsyncStorage.clear();
    await markWhatsNewSeen();
    await markCoachSeen('firstGroup');
    await render(<TipCard today={todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone)} onShowHelp={() => undefined} />);
    const style = StyleSheet.flatten(screen.getByTestId('tip-help').props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(TOUCH);
  });
});
