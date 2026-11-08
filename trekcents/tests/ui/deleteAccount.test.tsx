import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

// Identity design item 6: the last owner of a shared group is asked, never silently replaced.
test('the last owner of a shared group sees which groups go ownerless and must confirm again', async () => {
  const h = await makeApp();
  const del = jest.fn()
    .mockResolvedValueOnce({ ok: true, value: { ownerless: [{ groupId: 'g1', name: 'Goa' }] } })
    .mockResolvedValueOnce({ ok: true, value: { ownerless: null } });
  h.app.actions.deleteAccount = del;
  const onClose = jest.fn();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={onClose} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Delete my account' }));
  await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(del).toHaveBeenLastCalledWith([]); // no groups confirmed yet: none sent
  expect(await screen.findByText(/You're the only owner of Goa\. Nobody takes over automatically/)).toBeOnTheScreen();
  expect(onClose).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: 'Delete anyway' }));
  expect(del).toHaveBeenLastCalledWith(['g1']);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});
