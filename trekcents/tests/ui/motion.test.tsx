import React from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import { render, screen, act } from '@testing-library/react-native';
import { FadeIn, FadeOnChange } from '../../src/components/FadeIn';
import { freshIds } from '../../src/theme/motion';

test('the first render is the baseline: nothing on a loaded list is fresh', () => {
  expect(freshIds(null, ['a', 'b']).size).toBe(0);
});

test('only ids that were not there before are fresh', () => {
  expect([...freshIds(new Set(['a', 'b']), ['a', 'b', 'c'])]).toEqual(['c']);
  expect(freshIds(new Set(['a', 'b']), ['b']).size).toBe(0);
});

describe.each([[false], [true]])('with reduce motion %s', (reduce) => {
  beforeEach(() => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduce);
  });

  test('FadeIn always renders its content, animated or not', async () => {
    await render(<FadeIn animate><Text>row</Text></FadeIn>);
    expect(await screen.findByText('row')).toBeTruthy();
  });

  test('FadeOnChange keeps showing the latest value', async () => {
    const view = await render(<FadeOnChange value={1}><Text>{'₹1'}</Text></FadeOnChange>);
    await act(async () => { view.rerender(<FadeOnChange value={2}><Text>{'₹2'}</Text></FadeOnChange>); });
    expect(await screen.findByText('₹2')).toBeTruthy();
  });
});
