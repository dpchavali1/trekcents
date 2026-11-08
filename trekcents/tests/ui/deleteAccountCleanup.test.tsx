import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import { ErasePendingGate } from '../../src/features/app/ErasePendingGate';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

// Review 2026-11-08 #4: after the server deleted the account, a failed local erase must not leave the app running as
// that account or showing its data; only the erase is retried, never the deletion.
const mockClearPayHandles = jest.fn<Promise<void>, []>();
jest.mock('../../src/features/settings/payHandles', () => ({
  ...jest.requireActual('../../src/features/settings/payHandles'),
  clearPayHandles: () => mockClearPayHandles(),
}));
beforeEach(() => { mockClearPayHandles.mockReset(); mockClearPayHandles.mockResolvedValue(undefined); });

async function deleteThroughSettings(h: Awaited<ReturnType<typeof makeApp>>) {
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: true, value: { ownerless: null } });
  const onClose = jest.fn();
  const user = userEvent.setup();
  await render(<ErasePendingGate><SettingsSheet onClose={onClose} /><Text>private home</Text></ErasePendingGate>, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Delete my account' }));
  await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  return { user, onClose };
}

test('a failed local erase drops the account and shows only the erase screen', async () => {
  const h = await makeApp();
  const dropUid = jest.fn(); const setEraseFailed = jest.fn();
  Object.assign(h.app, { dropUid, setEraseFailed });
  mockClearPayHandles.mockRejectedValue(new Error('disk'));
  const { user } = await deleteThroughSettings(h);
  expect(await screen.findByTestId('erase-pending-gate')).toBeOnTheScreen();
  expect(dropUid).toHaveBeenCalled();
  expect(setEraseFailed).toHaveBeenLastCalledWith(true);
  expect(screen.queryByText('private home')).toBeNull();
  expect(screen.getByText('Your account was deleted')).toBeOnTheScreen();

  // Retrying while storage still fails keeps the gate up and says so.
  await user.press(screen.getByTestId('erase-pending-retry'));
  expect(await screen.findByText(/Still couldn't erase it/)).toBeOnTheScreen();
  expect(screen.queryByText('private home')).toBeNull();

  // Once the erase works the app opens again (signed out), and the server deletion is never repeated.
  mockClearPayHandles.mockResolvedValue(undefined);
  await user.press(screen.getByTestId('erase-pending-retry'));
  await waitFor(() => expect(screen.queryByTestId('erase-pending-gate')).toBeNull());
  expect(setEraseFailed).toHaveBeenLastCalledWith(false);
  expect(h.app.actions.deleteAccount).toHaveBeenCalledTimes(1);
  expect(await h.db.getFirstAsync("SELECT value FROM profile WHERE key = 'switch'", [])).toBeNull();
});

test('a clean erase closes Settings without the erase screen', async () => {
  const h = await makeApp();
  const dropUid = jest.fn(); const setEraseFailed = jest.fn();
  Object.assign(h.app, { dropUid, setEraseFailed });
  const { onClose } = await deleteThroughSettings(h);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(dropUid).toHaveBeenCalled();
  expect(setEraseFailed).toHaveBeenLastCalledWith(false);
  expect(screen.queryByTestId('erase-pending-gate')).toBeNull();
  expect(mockClearPayHandles).toHaveBeenCalled();
});
