// The full-screen bill photo: zoom by button (and gesture maths in tests/domain/zoom), Fit resets, Close closes.
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { Image } from 'react-native';
import { PhotoZoomModal } from '../../src/features/expenses/PhotoZoomModal';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const scaleOf = () => {
  const style = screen.getByTestId('photo-zoom-image').props.style;
  const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
  return flat.transform.find((t: object) => 'scale' in t).scale as number;
};

beforeEach(() => {
  jest.spyOn(Image, 'getSize').mockImplementation(((_uri: string, ok: (w: number, h: number) => void) => ok(2000, 1500)) as never);
});

test('zooms in and out by button within 1x..5x and Fit resets', async () => {
  const onClose = jest.fn();
  await render(<PhotoZoomModal visible uri="file:///bill.jpg" label="Bill photo for Lunch" onClose={onClose} />);
  const user = userEvent.setup();
  expect(scaleOf()).toBe(1);
  expect(screen.getByTestId('photo-zoom-out')).toBeDisabled();
  await user.press(screen.getByTestId('photo-zoom-in'));
  expect(scaleOf()).toBeCloseTo(1.25);
  await user.press(screen.getByTestId('photo-zoom-in'));
  expect(scaleOf()).toBeCloseTo(1.5625);
  await user.press(screen.getByTestId('photo-zoom-out'));
  expect(scaleOf()).toBeCloseTo(1.25);
  await user.press(screen.getByTestId('photo-zoom-fit'));
  expect(scaleOf()).toBe(1);
  for (let i = 0; i < 12; i++) if (!screen.getByTestId('photo-zoom-in').props.accessibilityState?.disabled) await user.press(screen.getByTestId('photo-zoom-in'));
  expect(scaleOf()).toBe(5);
});

test('Close closes, and the photo carries its label', async () => {
  const onClose = jest.fn();
  await render(<PhotoZoomModal visible uri="file:///bill.jpg" label="Bill photo for Lunch" onClose={onClose} />);
  expect(screen.getByLabelText('Bill photo for Lunch')).toBeTruthy();
  await userEvent.setup().press(screen.getByTestId('photo-zoom-close'));
  expect(onClose).toHaveBeenCalled();
});
