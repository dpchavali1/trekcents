// Design review 2026-11-11 F1: purpose chips on "New group" suggest a name; the purpose itself is never sent or stored.
import { makeApp } from './testApp';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';
import { setLanguage } from '../../src/i18n';
import resources from '../../src/i18n/resources.json';
import { GROUP_PURPOSES, nameForPurpose } from '../../src/domain/groupPurposes';

afterEach(async () => { await act(async () => { await setLanguage('en'); }); });

test('every purpose label and example has hi and te translations', () => {
  const table = resources as Record<string, { hi?: string; te?: string }>;
  for (const key of [...GROUP_PURPOSES.flatMap((p) => [p.label, p.example]), "What's it for?"]) {
    expect([key, Boolean(table[key]?.hi), Boolean(table[key]?.te)]).toEqual([key, true, true]);
  }
});

test('nameForPurpose fills an empty or still-suggested name and keeps a typed one', () => {
  expect(nameForPurpose('', null, 'Our flat')).toBe('Our flat');
  expect(nameForPurpose('Our flat', 'Our flat', 'Team lunch')).toBe('Team lunch');
  expect(nameForPurpose('Our flat', 'Our flat', null)).toBe('');
  expect(nameForPurpose('Flat 4B', 'Our flat', 'Team lunch')).toBe('Flat 4B');
});

test('tapping a purpose suggests a name, a typed name is kept, and the request carries no purpose', async () => {
  const call = jest.fn(async (_name: string, _data?: unknown) => { throw Object.assign(new Error('x'), { code: 'unavailable' }); });
  const h = await makeApp({ call });
  const user = userEvent.setup();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={jest.fn()} />, { wrapper: h.wrapper });
  for (const label of ['Trip', 'Home', 'Event', 'Friends', 'Work', 'Other']) expect(screen.getByText(label)).toBeOnTheScreen();

  const name = screen.getByTestId('group-name');
  expect(name.props.placeholder).toBe('Goa weekend');
  await user.press(screen.getByTestId('purpose-home'));
  expect(name.props.value).toBe('Our flat');
  expect(name.props.placeholder).toBe('Our flat');
  expect(screen.getByTestId('purpose-home').props.accessibilityState).toMatchObject({ selected: true });

  // Switching chips replaces a name that is still the suggestion.
  await user.press(screen.getByTestId('purpose-work'));
  expect(name.props.value).toBe('Team lunch');
  // Tapping the picked chip again turns it off and clears its suggestion.
  await user.press(screen.getByTestId('purpose-work'));
  expect(name.props.value).toBe('');
  expect(screen.getByTestId('purpose-work').props.accessibilityState).toMatchObject({ selected: false });

  await user.type(name, 'Flat 4B');
  await user.press(screen.getByTestId('purpose-event'));
  expect(name.props.value).toBe('Flat 4B');

  await user.type(screen.getByTestId('person-0'), 'Asha');
  await user.type(screen.getByTestId('person-1'), 'Bala');
  await user.press(screen.getByTestId('create-group-submit'));
  const sent = call.mock.calls.find(([n]) => n === 'v2CreateGroup');
  expect(sent).toBeDefined();
  expect(JSON.stringify(sent![1])).toContain('Flat 4B');
  expect(JSON.stringify(sent![1])).not.toMatch(/purpose|"Event"|"event"/);
});

test('in Hindi the chip shows and fills the Hindi text', async () => {
  await act(async () => { await setLanguage('hi'); });
  const h = await makeApp({ call: jest.fn(async () => ({ displayName: null })) });
  const user = userEvent.setup();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={jest.fn()} />, { wrapper: h.wrapper });
  expect(screen.getByText('घर')).toBeOnTheScreen();
  await user.press(screen.getByTestId('purpose-home'));
  expect(screen.getByTestId('group-name').props.value).toBe('हमारा फ़्लैट');
});
