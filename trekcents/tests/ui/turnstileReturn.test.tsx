import { render } from '@testing-library/react-native';
import React from 'react';

import { router } from 'expo-router';
import TurnstileReturn from '../../src/app/turnstile';

jest.mock('expo-router', () => ({ router: { canGoBack: jest.fn(), back: jest.fn(), replace: jest.fn() } }));
const mockRouter = router as unknown as { canGoBack: jest.Mock; back: jest.Mock; replace: jest.Mock };

beforeEach(() => jest.clearAllMocks());

test('the human check return link steps back to the screen underneath', async () => {
  mockRouter.canGoBack.mockReturnValue(true);
  await render(<TurnstileReturn />);
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
  expect(mockRouter.replace).not.toHaveBeenCalled();
});

test('with nothing to go back to (app restarted) it goes home', async () => {
  mockRouter.canGoBack.mockReturnValue(false);
  await render(<TurnstileReturn />);
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  expect(mockRouter.back).not.toHaveBeenCalled();
});
