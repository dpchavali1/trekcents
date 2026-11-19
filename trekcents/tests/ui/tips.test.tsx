import { makeApp } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { expenseInput } from '../data/harness';
import { markCoachSeen } from '../../src/features/app/coachStore';
import { markWhatsNewSeen } from '../../src/features/app/whatsNewStore';
import { readTipState, setTipsOff, writeTipState } from '../../src/features/app/tipsStore';
import { HelpList } from '../../src/features/settings/HelpList';
import { TipCard } from '../../src/features/app/TipCard';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { helpFor } from '../../src/help/content';
import { EMPTY_TIP_STATE, TIPS, markTipSeen, parseTipState, tipForToday, visibleTips } from '../../src/help/tips';
import { todayIn } from '../../src/domain/dates';

const today = () => todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone);

describe('tip content', () => {
  test('ids are unique, every language is written, and each tip opens a phone Help answer', () => {
    expect(new Set(TIPS.map((x) => x.id)).size).toBe(TIPS.length);
    const appEntries = new Set(helpFor('app').flatMap((g) => g.entries.map((e) => e.id)));
    for (const x of TIPS) {
      for (const l of ['en', 'hi', 'te'] as const) expect(x.text[l].length).toBeGreaterThan(20);
      expect(appEntries.has(x.help)).toBe(true);
    }
  });

  test('a tip for a feature that is switched off is left out', () => {
    const ids = visibleTips((f) => f !== 'recurringExpenses').map((x) => x.id);
    expect(ids).not.toContain('recurring');
    expect(ids).toContain('remind');
  });
});

describe('one tip a day', () => {
  const tips = TIPS.slice(0, 3);
  test('shows the first unseen tip, then waits until the next day', () => {
    expect(tipForToday(EMPTY_TIP_STATE, '2026-11-07', tips)?.id).toBe(tips[0].id);
    const after = markTipSeen(EMPTY_TIP_STATE, tips[0].id, '2026-11-07');
    expect(tipForToday(after, '2026-11-07', tips)).toBeNull();
    expect(tipForToday(after, '2026-11-08', tips)?.id).toBe(tips[1].id);
  });

  test('nothing when tips are off or all have been seen', () => {
    expect(tipForToday({ ...EMPTY_TIP_STATE, off: true }, '2026-11-07', tips)).toBeNull();
    expect(tipForToday({ seen: tips.map((x) => x.id), lastDay: '2026-11-01', off: false }, '2026-11-07', tips)).toBeNull();
  });

  test('stored state that cannot be read starts fresh', () => {
    expect(parseTipState('not json')).toEqual(EMPTY_TIP_STATE);
    expect(parseTipState(JSON.stringify({ seen: ['a', 3], lastDay: 5, off: 'yes' }))).toEqual({ seen: ['a'], lastDay: null, off: false });
  });
});

describe('Home tip card', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await markWhatsNewSeen();
    await markCoachSeen('firstGroup');
  });

  async function homeWithGroup() {
    const h = await makeApp();
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
    return h;
  }

  test('shows one tip; Got it saves it and hides tips for the rest of the day', async () => {
    const h = await homeWithGroup();
    const user = userEvent.setup();
    const first = await render(<HomeScreen />, { wrapper: h.wrapper });
    const firstId = visibleTips()[0].id;
    expect(await screen.findByTestId(`tip-${firstId}`)).toBeOnTheScreen();
    await user.press(screen.getByTestId('tip-dismiss'));
    expect(screen.queryByTestId('tip-card')).not.toBeOnTheScreen();
    expect(await readTipState()).toEqual({ seen: [firstId], lastDay: today(), off: false });
    await first.unmount();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await screen.findByText('Your groups');
    expect(screen.queryByTestId('tip-card')).not.toBeOnTheScreen();
  });

  test('the next day brings the next tip', async () => {
    const [a, b] = visibleTips();
    await writeTipState({ seen: [a.id], lastDay: '2000-01-01', off: false });
    const h = await homeWithGroup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    expect(await screen.findByTestId(`tip-${b.id}`)).toBeOnTheScreen();
  });

  test('waits while What’s new is showing', async () => {
    await AsyncStorage.clear();
    await markCoachSeen('firstGroup');
    await AsyncStorage.setItem('monisplit.whatsNew.seen.v1', 'older-release');
    const h = await homeWithGroup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    expect(await screen.findByTestId('whats-new')).toBeOnTheScreen();
    expect(screen.queryByTestId('tip-card')).not.toBeOnTheScreen();
  });

  test('stays hidden while Home holds it back (no group yet)', async () => {
    await render(<TipCard today={today()} when={false} onShowHelp={() => undefined} />);
    await act(async () => { await readTipState(); });
    expect(screen.queryByTestId('tip-card')).not.toBeOnTheScreen();
  });

  test('a card already on Home follows the Settings toggle', async () => {
    await render(<TipCard today={today()} onShowHelp={() => undefined} />);
    expect(await screen.findByTestId('tip-card')).toBeOnTheScreen();
    await act(async () => { await setTipsOff(true); });
    expect(screen.queryByTestId('tip-card')).not.toBeOnTheScreen();
    await act(async () => { await setTipsOff(false); });
    expect(screen.getByTestId('tip-card')).toBeOnTheScreen();
  });

  test('dismissing keeps the stored on/off choice instead of the card’s copy', async () => {
    const user = userEvent.setup();
    await render(<TipCard today={today()} onShowHelp={() => undefined} />);
    await screen.findByTestId('tip-card');
    await AsyncStorage.setItem('monisplit.tips.v1', JSON.stringify({ ...EMPTY_TIP_STATE, off: true }));
    await user.press(screen.getByTestId('tip-dismiss'));
    expect(await readTipState()).toEqual({ seen: [visibleTips()[0].id], lastDay: today(), off: true });
  });

  test('Show me how opens Help at that answer, and tips can be turned off one step back', async () => {
    const h = await homeWithGroup();
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    const tip = visibleTips()[0];
    await user.press(await screen.findByTestId('tip-help'));
    expect(await screen.findByTestId(`help-${tip.help}`)).toBeOnTheScreen();
    expect(screen.getByTestId(`help-${tip.help}`)).toHaveProp('accessibilityState', expect.objectContaining({ expanded: true }));
    await user.press(screen.getByTestId('settings-sheet-back'));
    expect(await screen.findByRole('switch', { name: 'Tip of the day' })).toBeChecked();
    await user.press(screen.getByTestId('toggle-tips'));
    expect((await readTipState()).off).toBe(true);
    expect(screen.getByRole('switch', { name: 'Tip of the day' })).not.toBeChecked();
  });
});

test('Help opened at an answer starts in its topic with that answer open', async () => {
  await render(<HelpList initialEntry="recurring" />);
  expect(screen.getByTestId('help-back')).toBeOnTheScreen();
  expect(screen.getByText(/Make one: give it a name/)).toBeOnTheScreen();
});
