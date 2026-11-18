import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { HelpList } from '../../src/features/settings/HelpList';
import { answerBlocks, helpFor, searchHelp } from '../../src/help/content';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

test('Help lists every way to add an expense, in order, for the phone only', () => {
  const adding = helpFor('app').find((g) => g.id === 'adding');
  expect(adding?.entries.map((x) => x.id)).toEqual([
    'ways', 'add-manual', 'share-text', 'share-image', 'share-review', 'share-duplicates', 'share-limits', 'share-several', 'share-privacy', 'capture-menu', 'paste', 'inbox', 'ios-save', 'one-tap', 'quick-actions', 'share-tips',
  ]);
  expect(helpFor('web').some((g) => g.id === 'adding')).toBe(false);
  for (const x of adding!.entries) for (const l of ['en', 'hi', 'te'] as const) expect(x.a[l].length).toBeGreaterThan(20);
});

test('Help opens a topic tile, shows only its questions, and goes back', async () => {
  const user = userEvent.setup();
  await render(<HelpList />);
  expect(screen.queryByTestId('help-share-text')).toBeNull();
  await user.press(screen.getByTestId('help-topic-adding'));
  expect(screen.getByText('Ways to add an expense')).toBeOnTheScreen();
  expect(screen.queryByTestId('help-invite')).toBeNull();
  await user.press(screen.getByTestId('help-share-text'));
  expect(screen.getByText(/Nothing is added until you tap Add expense/)).toBeOnTheScreen();
  await user.press(screen.getByTestId('help-back'));
  expect(screen.getByTestId('help-topic-people')).toBeOnTheScreen();
});

test('Help search finds answers across topics and says when nothing matches', async () => {
  const user = userEvent.setup();
  await render(<HelpList />);
  await user.type(screen.getByTestId('help-search'), 'currency');
  expect(screen.getByTestId('help-currency')).toBeOnTheScreen();
  expect(screen.queryByTestId('help-topic-people')).toBeNull();
  await user.clear(screen.getByTestId('help-search'));
  await user.type(screen.getByTestId('help-search'), 'zzqx');
  expect(screen.getByText(/No answers match/)).toBeOnTheScreen();
});

test('Search matches English words in another language and answers split into steps', () => {
  expect(searchHelp(helpFor('app'), 'hi', 'invite').some((h) => h.entry.id === 'invite')).toBe(true);
  expect(searchHelp(helpFor('app'), 'en', '   ')).toEqual([]);
  expect(answerBlocks('Intro\n1. Open it\n2. Tap Save\n\n• A note\nDone')).toEqual([
    { kind: 'para', text: 'Intro' }, { kind: 'step', n: '1', text: 'Open it' }, { kind: 'step', n: '2', text: 'Tap Save' },
    { kind: 'bullet', text: 'A note' }, { kind: 'para', text: 'Done' },
  ]);
});

test('Help starts with plain basics: a worked example and the words to know, in every language', () => {
  const app = helpFor('app');
  expect(app.map((g) => g.id).slice(0, 2)).toEqual(['start', 'words']);
  expect(app[0].entries.map((x) => x.id)).toEqual(['what', 'free', 'example', 'sample', 'create']);
  expect(helpFor('web')[0].entries.map((x) => x.id)).toEqual(['what', 'free', 'example', 'create', 'why', 'signin']);
  // The web has no "Ways to add" topic, so its paste path lives under Expenses (the landing page links to it).
  expect(helpFor('web').find((g) => g.id === 'expenses')?.entries.some((x) => x.id === 'paste-web')).toBe(true);
  const words = app[1].entries[0];
  for (const l of ['en', 'hi', 'te'] as const) expect(answerBlocks(words.a[l]).filter((b) => b.kind === 'bullet').length).toBeGreaterThanOrEqual(8);
  expect(searchHelp(app, 'en', 'owe').some((h) => h.entry.id === 'glossary')).toBe(true);
});

test('Help has no video guides any more', async () => {
  await render(<HelpList />);
  expect(screen.queryByText('Watch how')).toBeNull();
  expect(screen.getByTestId('help-topic-words')).toBeOnTheScreen();
});
