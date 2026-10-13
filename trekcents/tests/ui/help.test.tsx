import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { HelpList } from '../../src/features/settings/HelpList';
import { helpFor } from '../../src/help/content';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('Help lists every way to add an expense, in order, for the phone only', () => {
  const adding = helpFor('app').find((g) => g.id === 'adding');
  expect(adding?.entries.map((x) => x.id)).toEqual([
    'ways', 'add-manual', 'share-text', 'share-image', 'share-review', 'share-duplicates', 'share-limits', 'share-several', 'share-privacy', 'share-tips',
  ]);
  expect(helpFor('web').some((g) => g.id === 'adding')).toBe(false);
  for (const x of adding!.entries) for (const l of ['en', 'hi', 'te'] as const) expect(x.a[l].length).toBeGreaterThan(20);
});

test('Help screen shows the new section and opens the share guide', async () => {
  const user = userEvent.setup();
  await render(<HelpList />);
  expect(screen.getByText('Ways to add an expense')).toBeOnTheScreen();
  await user.press(screen.getByTestId('help-share-text'));
  expect(screen.getByText(/Nothing is added until you tap Add expense/)).toBeOnTheScreen();
});
