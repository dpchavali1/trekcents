import { makeApp, mockCredentials } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

async function open() {
  const h = await makeApp();
  const dropUid = jest.fn();
  h.app.dropUid = dropUid;
  const onClose = jest.fn();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={onClose} />, { wrapper: h.wrapper });
  await user.press(screen.getByRole('button', { name: 'Account and recovery' }));
  return { h, user, dropUid, onClose };
}

test('Account offers Sign out, and cancelling keeps the account and its trips', async () => {
  const { h, user, dropUid } = await open();
  await user.press(screen.getByRole('button', { name: 'Sign out' }));
  expect(screen.getByText('Sign out of MoniSplit?')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Keep my data' }));
  expect(dropUid).not.toHaveBeenCalled();
  expect((await h.db.getAllAsync('SELECT group_id FROM groups', [])).length).toBeGreaterThan(0);
});

test('confirming signs out: trips and the credential are gone and the app returns to signed-out', async () => {
  const { h, user, dropUid, onClose } = await open();
  await user.press(screen.getByRole('button', { name: 'Sign out' }));
  await user.press(screen.getAllByRole('button', { name: 'Sign out' }).at(-1)!);
  await waitFor(() => expect(dropUid).toHaveBeenCalled());
  expect(onClose).toHaveBeenCalled();
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
  expect(mockCredentials.current).toBeNull();
});
