import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { pickLanguage } from '../../src/i18n/core';
import { currentLanguage, restoreLanguage, setLanguage } from '../../src/i18n';
import resources from '../../src/i18n/resources.json';

jest.mock('expo-localization', () => ({ getLocales: jest.fn(() => [{ languageCode: 'en', languageTag: 'en-US' }]) }));
const device = (...tags: string[]) => jest.mocked(getLocales).mockReturnValue(tags.map((tag) => ({ languageTag: tag, languageCode: tag.split('-')[0] })) as never);

beforeEach(async () => { await AsyncStorage.clear(); await act(async () => { await setLanguage('en'); }); await AsyncStorage.clear(); });
afterEach(async () => { await act(async () => { await setLanguage('en'); }); });

describe('start-up language precedence', () => {
  test('a saved choice always wins over the device', () => {
    expect(pickLanguage('en', ['te-IN'])).toBe('en');
    expect(pickLanguage('hi', ['te-IN'])).toBe('hi');
  });
  test('with nothing saved, the first supported device language is used, in device order', () => {
    expect(pickLanguage(null, ['te-IN'])).toBe('te');
    expect(pickLanguage(null, ['ta-IN', 'hi_IN'])).toBe('hi');
    expect(pickLanguage(null, ['en-GB', 'te-IN'])).toBe('en');
  });
  test('falls back to English for unsupported, missing or junk values', () => {
    expect(pickLanguage(null, ['fr-FR', 'ta'])).toBe('en');
    expect(pickLanguage('xx', [])).toBe('en');
    expect(pickLanguage(undefined, [null, undefined])).toBe('en');
  });

  test('a Telugu phone starts in Telugu on first launch; the detection is not saved', async () => {
    device('te-IN');
    await act(async () => { await restoreLanguage(); });
    expect(currentLanguage()).toBe('te');
    expect(await AsyncStorage.getItem('trekcents.language.v1')).toBeNull();
  });
  test('a saved English choice wins on a Hindi phone', async () => {
    device('hi-IN');
    await AsyncStorage.setItem('trekcents.language.v1', 'en');
    await act(async () => { await restoreLanguage(); });
    expect(currentLanguage()).toBe('en');
  });
});

test('Telugu and Hindi money actions each have their own label', () => {
  const r = resources as Record<string, { hi: string; te: string }>;
  const actions = ['Write off', 'Cancel', 'Undo', 'Revoke', 'Settle'];
  for (const lang of ['hi', 'te'] as const) {
    const labels = actions.map((key) => r[key][lang]);
    if (lang === 'te') expect(new Set(labels).size).toBe(actions.length);
    expect(r['Write off'][lang]).not.toBe(r.Cancel[lang]);
  }
  expect(r['Write off'].hi).not.toBe('माफ़ करें');
  expect(r.Settle.te).not.toBe('చెల్లించండి');
  for (const key of ['Balance', 'Your balance', 'Paid / Share / Balance']) expect(r[key].te).not.toMatch(/నిల్వ/);
  // One Telugu phrase for the settled state.
  for (const key of ["You're settled up", 'All settled', 'All settled up', 'Everyone is even', 'Settled']) expect(r[key].te).toMatch(/లెక్క(లు)? సరిపో/);
});

test('a quick-pick chip fills the description with the label it shows, in Hindi', async () => {
  await act(async () => { await setLanguage('hi'); });
  const h = await makeApp(); const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await user.press(await screen.findByTestId('open-entry'));
  const chip = await screen.findByTestId('entry-pick-Dinner');
  expect(chip).toHaveTextContent('रात का खाना');
  await user.press(chip);
  expect(screen.getByTestId('entry-description')).toHaveDisplayValue('रात का खाना');
  expect(chip).toBeSelected();
  h.db.kill();
});
