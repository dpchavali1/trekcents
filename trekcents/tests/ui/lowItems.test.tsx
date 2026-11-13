// App review 2026-11-12 batch 7 (low items): text-size cap, banner announcements, Chip shrink, ExpenseForm Row
// labels, Edited-by on the meta line, Inbox amount, RepaymentSheet hierarchy.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
import { act, render, screen } from '@testing-library/react-native';
import React from 'react';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import { Body, Chip } from '../../src/components/ui';
import { JoinBanner } from '../../src/features/app/JoinBanner';
import { UpdateBanner } from '../../src/features/app/UpdateBanner';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MAX_TEXT_SCALE, textCap } from '../../src/theme';

const announce = () => jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
afterEach(() => jest.restoreAllMocks());

test('the text cap keeps app size times phone size within MAX_TEXT_SCALE, and never below 1', () => {
  expect(textCap(1)).toBe(MAX_TEXT_SCALE);
  expect(textCap(1.5) * 1.5).toBeCloseTo(MAX_TEXT_SCALE);
  expect(textCap(0.85)).toBeGreaterThan(MAX_TEXT_SCALE);
  expect(textCap(5)).toBe(1);
});

test('shared text carries the cap, and a Chip label can shrink inside its pill', async () => {
  await render(<><Body testID="b">hello</Body><Chip label="Small (default)" onPress={() => undefined} testID="c" /></>);
  expect(screen.getByTestId('b').props.maxFontSizeMultiplier).toBeGreaterThanOrEqual(1);
  const label = screen.getByText('Small (default)');
  expect(StyleSheet.flatten(label.props.style).flexShrink).toBe(1);
});

test('JoinBanner announces itself and names what its buttons do', async () => {
  const say = announce();
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 360, height: 640 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}><JoinBanner groupName="Trip" onOpen={() => undefined} onDismiss={() => undefined} /></SafeAreaProvider>);
  expect(say).toHaveBeenCalledWith('Someone joined “Trip”');
  expect(screen.getByLabelText('Dismiss notice')).toBeTruthy();
  expect(screen.getByRole('button', { name: /Someone joined/ }).props.accessibilityHint).toBe('Opens the group');
});

test('UpdateBanner announces when a newer store version is found', async () => {
  const say = announce();
  const d = {
    check: async () => ({ updateAvailable: true, storeVersion: '1.1.0' }),
    start: async () => true,
    currentVersion: () => '1.0.0',
    platform: 'ios' as const,
    dismissed: { get: async () => null, set: async () => undefined },
  };
  await render(<UpdateBanner deps={d} />);
  await screen.findByText('A new version of MoniSplit is available.');
  await act(async () => undefined);
  expect(say).toHaveBeenCalledWith('A new version of MoniSplit is available.');
});
