// UX phase 4 (visual polish): outlined secondary buttons, vector icons on chips,
// skeletons while data is read, and an inline Try again when a read fails.
import { makeApp } from './testApp';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppDataTestProvider, useLive, type AppData } from '../../src/features/app/AppData';
import { Button, Chip, LoadError, Skeleton } from '../../src/components/ui';
import { light } from '../../src/theme/tokens';

const styleOf = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style);

test('secondary buttons are an accent outline, not a filled lavender block; primary stays filled', async () => {
  await render(
    <View>
      <Button title="Main" onPress={() => {}} testID="primary" />
      <Button title="Other" tone="secondary" onPress={() => {}} testID="secondary" />
    </View>,
  );
  expect(styleOf('primary')).toMatchObject({ backgroundColor: light.accent, borderWidth: 0 });
  expect(styleOf('secondary')).toMatchObject({ backgroundColor: 'transparent', borderWidth: 1, borderColor: light.accent });
});

test('a chip shows its vector icon beside a plain-text label', async () => {
  const svgs = () => (JSON.stringify(screen.toJSON()).match(/"type":"RNSVG\w*Path"/g) ?? []).length;
  const view = await render(<Chip label="Scan bill" onPress={() => {}} />);
  expect(svgs()).toBe(0);
  await view.rerender(<Chip label="Scan bill" icon="receipt" onPress={() => {}} />);
  expect(screen.getByText('Scan bill')).toBeTruthy();
  expect(svgs()).toBeGreaterThan(0);
});

test('a skeleton is announced as loading', async () => {
  await render(<Skeleton rows={2} testID="sk" />);
  const sk = screen.getByTestId('sk');
  expect(sk.props.accessibilityRole).toBe('progressbar');
  expect(sk.props.accessibilityLabel).toBe('Loading…');
});

test('a failed read shows its message with Try again, which runs the read again', async () => {
  const h = await makeApp();
  let calls = 0;
  function Result() {
    const data = useLive(async () => { calls += 1; if (calls === 1) throw new Error('disk busy'); return 'Loaded'; }, []);
    if (data.error) return <LoadError message={`Couldn't read: ${data.error.message}`} onRetry={data.retry} testID="err" />;
    return data.value === undefined ? <Skeleton testID="loading" /> : <Chip label={data.value} onPress={() => {}} />;
  }
  const value: AppData = { ...h.app, version: 0, changed: () => {} };
  const view = await render(<AppDataTestProvider value={value}><Result /></AppDataTestProvider>);
  await act(async () => {});
  expect(screen.getByText("Couldn't read: disk busy")).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('err-retry')); });
  expect(calls).toBe(2);
  expect(screen.getByText('Loaded')).toBeTruthy();
  expect(screen.queryByTestId('err')).toBeNull();
  await view.unmount(); h.db.kill();
});
