import { makeApp } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { recoverCloudAccount } from '../../src/data/cloud';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

const recover = recoverCloudAccount as jest.Mock;
beforeEach(() => recover.mockReset());

async function open() {
  const h = await makeApp();
  const adopt = jest.fn();
  h.app.adoptUid = adopt;
  const onClose = jest.fn();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={onClose} />, { wrapper: h.wrapper });
  return { h, user, adopt, onClose };
}
const enter = async (user: ReturnType<typeof userEvent.setup>, code: string) => {
  await user.press(screen.getByRole('button', { name: 'Recover my trips' }));
  await user.type(screen.getByLabelText('8-digit recovery code'), code);
  await user.press(screen.getByRole('button', { name: 'Recover' }));
};

test('no longer promises recovery "later", and says how to be able to recover', async () => {
  await open();
  expect(screen.queryByText(/until account recovery arrives/)).not.toBeOnTheScreen();
  expect(screen.getByText(/link a web account/i)).toBeOnTheScreen();
});

test('a good code signs in as the account, replaces the local trips and closes', async () => {
  const { h, user, adopt, onClose } = await open();
  recover.mockResolvedValue('acct-uid');
  expect(await h.app.repo.listExpenses('u1', 'g1')).toBeDefined();
  await enter(user, '12345678');
  expect(recover).toHaveBeenCalledWith('12345678');
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct-uid'));
  expect(onClose).toHaveBeenCalled();
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
});

test('a rejected code says so and leaves the trips on the phone alone', async () => {
  const { h, user, adopt, onClose } = await open();
  recover.mockRejectedValue(Object.assign(new Error('x'), { code: 'not-found', details: { code: 'RECOVERY_CODE_INVALID' } }));
  await enter(user, '00000000');
  expect(await screen.findByText(/expired or was already used/)).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect((await h.db.getAllAsync('SELECT group_id FROM groups', [])).length).toBeGreaterThan(0);
});

test('asks for all eight digits before calling the server', async () => {
  const { user } = await open();
  await enter(user, '1234');
  expect(await screen.findByText('Enter the 8-digit code.')).toBeOnTheScreen();
  expect(recover).not.toHaveBeenCalled();
});
