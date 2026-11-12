import { makeApp, mockCredentials } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { recoverCloudAccount } from '../../src/data/cloud';
import { readMerchantGroup, writeMerchantGroup } from '../../src/share/state';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

// Erasing the payment handles fails once in the cleanup test below (a SwitchCleanupError).
const mockClearPayHandles = jest.fn();
jest.mock('../../src/features/settings/payHandles', () => {
  const actual = jest.requireActual('../../src/features/settings/payHandles');
  return { ...actual, clearPayHandles: (...a: unknown[]) => mockClearPayHandles(...a) ?? actual.clearPayHandles() };
});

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
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Recover my groups with a code' }));
  await user.type(screen.getByLabelText('8-digit recovery code'), code);
  await user.press(screen.getByRole('button', { name: 'Recover' }));
  if (code.length === 8) await user.press(screen.getByRole('button', { name: 'Replace and recover' }));
};

test('no longer promises recovery "later", and says how to be able to recover', async () => {
  const { user } = await open();
  await user.press(screen.getByTestId('settings-account'));
  expect(screen.queryByText(/until account recovery arrives/)).not.toBeOnTheScreen();
  expect(screen.getByText(/add email sign-in/i)).toBeOnTheScreen();
});

test('a good code signs in as the account, replaces the local trips and closes', async () => {
  const { h, user, adopt, onClose } = await open();
  recover.mockImplementation(async () => { mockCredentials.staged = 'acct-uid'; return 'acct-uid'; });
  expect(await h.app.repo.listExpenses('u1', 'g1')).toBeDefined();
  await writeMerchantGroup('u1', 'uber', 'g1');
  await enter(user, '12345678');
  expect(recover).toHaveBeenCalledWith('12345678');
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct-uid'));
  expect(await readMerchantGroup('u1', 'uber')).toBeNull(); // merchant memory is wiped with the rest
  expect(onClose).toHaveBeenCalled();
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
  // Committed only after the wipe; the database now records the new account and no switch is pending.
  expect(mockCredentials).toMatchObject({ current: 'acct-uid', staged: null });
  expect(await h.db.getAllAsync('SELECT key, value FROM profile', [])).toEqual([{ key: 'account', value: 'acct-uid' }]);
});

test('a lost answer after the new credential arrived still finishes the switch', async () => {
  const { h, user, adopt } = await open();
  recover.mockImplementation(async () => { mockCredentials.staged = 'acct-uid'; throw Object.assign(new Error('x'), { code: 'timeout' }); });
  await enter(user, '12345678');
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct-uid'));
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
});

test('canceling the replacement keeps local trips and never uses the recovery code', async () => {
  const { h, user, adopt } = await open();
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Recover my groups with a code' }));
  await user.type(screen.getByLabelText('8-digit recovery code'), '12345678');
  await user.press(screen.getByRole('button', { name: 'Recover' }));
  expect(screen.getByText('Replace groups on this phone?')).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Keep groups on this phone' }));
  expect(recover).not.toHaveBeenCalled();
  expect(adopt).not.toHaveBeenCalled();
  expect((await h.db.getAllAsync('SELECT group_id FROM groups', [])).length).toBeGreaterThan(0);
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

test('recovery refused because this phone\'s account already has trips says to reset first, and keeps the trips', async () => {
  const { h, user, adopt } = await open();
  recover.mockRejectedValue(Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'IDENTITY_IN_USE' } }));
  await enter(user, '12345678');
  expect(await screen.findByText(/already has groups, so it can't switch accounts\. Use "Reset MoniSplit on this phone" first/)).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect((await h.db.getAllAsync('SELECT group_id FROM groups', [])).length).toBeGreaterThan(0);
});

test('2.7: a recovery code refused because the account signs in with email points to email sign-in, and keeps the trips', async () => {
  const { h, user, adopt } = await open();
  recover.mockRejectedValue(Object.assign(new Error('x'), { code: 'failed-precondition', details: { code: 'USE_EMAIL_SIGN_IN' } }));
  await enter(user, '12345678');
  expect(await screen.findByText(/This account signs in with email\. Use "Sign in with email" above instead of a code/)).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect((await h.db.getAllAsync('SELECT group_id FROM groups', [])).length).toBeGreaterThan(0);
});

test('review 11-07: when erasing local data fails after the code was accepted, Try again finishes without reusing the code', async () => {
  const { h, user, adopt } = await open();
  recover.mockImplementation(async () => { mockCredentials.staged = 'acct-uid'; return 'acct-uid'; });
  mockClearPayHandles.mockImplementationOnce(() => Promise.reject(new Error('storage full')));
  await enter(user, '12345678');
  expect(await screen.findByText(/so you weren't switched/)).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect(mockCredentials).toMatchObject({ current: 'u1', staged: 'acct-uid' });

  await user.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct-uid'));
  expect(recover).toHaveBeenCalledTimes(1);
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
  expect(mockCredentials).toMatchObject({ current: 'acct-uid', staged: null });
});
