// Identity isolation 2.4: Settings signs a phone in with an email code, or adds email sign-in to its account.
import { makeApp, mockCloud, mockCredentials } from './testApp';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

// Erasing the payment handles fails once in the cleanup test below (a SwitchCleanupError).
// The human check opens the system browser; here it returns a token.
jest.mock('../../src/data/humanCheck', () => ({ getHumanCheckToken: jest.fn(async () => 'human-tok') }));
const mockClearPayHandles = jest.fn();
jest.mock('../../src/features/settings/payHandles', () => {
  const actual = jest.requireActual('../../src/features/settings/payHandles');
  return { ...actual, clearPayHandles: (...a: unknown[]) => mockClearPayHandles(...a) ?? actual.clearPayHandles() };
});

const err = (code: string) => Object.assign(new Error(code), { code: 'failed-precondition', details: { code } });

async function open(methods: { email: string | null; providers: string[] } = { email: null, providers: [] }) {
  const h = await makeApp();
  const adopt = jest.fn();
  h.app.adoptUid = adopt;
  const call = jest.fn(async (name: string, data?: unknown) => {
    if (name === 'v2GetSignInMethods') return methods;
    if (name === 'v2StartEmailEnroll') return { sent: true };
    if (name === 'v2VerifyEmailEnroll') return { email: (data as { email: string }).email };
    throw new Error(`unexpected ${name}`);
  });
  const emailSignIn = { start: jest.fn(async () => undefined), verify: jest.fn(async () => { mockCredentials.staged = 'acct'; return 'acct'; }) };
  mockCloud.call = call;
  mockCloud.emailSignIn = emailSignIn;
  const onClose = jest.fn();
  const user = userEvent.setup();
  await render(<SettingsSheet onClose={onClose} />, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-account'));
  return { h, user, adopt, onClose, call, emailSignIn };
}
type User = ReturnType<typeof userEvent.setup>;
async function enterEmailAndCode(user: User, email: string, code: string, confirm: string) {
  await user.type(screen.getByLabelText('Email address'), email);
  await user.press(screen.getByRole('button', { name: 'Send code' }));
  await user.type(await screen.findByLabelText('6-digit code'), code);
  await user.press(screen.getByRole('button', { name: confirm }));
}
const groups = (h: Awaited<ReturnType<typeof makeApp>>) => h.db.getAllAsync('SELECT group_id FROM groups', []);

test('a device-only account adds email sign-in and Settings then shows the address', async () => {
  const { user, call } = await open();
  expect(screen.getByText(/signed in without an email/)).toBeOnTheScreen();
  await user.press(await screen.findByRole('button', { name: 'Add email sign-in' }));
  await enterEmailAndCode(user, 'Me@Example.test', '123456', 'Add this email');
  expect(call).toHaveBeenCalledWith('v2StartEmailEnroll', { email: 'me@example.test' });
  expect(call).toHaveBeenCalledWith('v2VerifyEmailEnroll', { email: 'me@example.test', code: '123456' });
  expect(await screen.findByText('me@example.test now signs in to this account on any phone and on the web.')).toBeOnTheScreen();
  expect(screen.getByText(/Signed in as me@example.test/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Add email sign-in' })).not.toBeOnTheScreen();
});

test('an address that signs in to another account is refused with the server’s message', async () => {
  const { user, call } = await open();
  call.mockImplementation(async (name: string) => {
    if (name === 'v2GetSignInMethods') return { email: null, providers: [] };
    if (name === 'v2StartEmailEnroll') return { sent: true };
    throw err('EMAIL_IN_USE');
  });
  await user.press(await screen.findByRole('button', { name: 'Add email sign-in' }));
  await enterEmailAndCode(user, 'taken@example.test', '123456', 'Add this email');
  expect(await screen.findByText('That email already signs in to a different account. Nothing was changed.')).toBeOnTheScreen();
});

test('signing in to a different account warns first, then replaces local trips and adopts the account', async () => {
  const { h, user, adopt, onClose, emailSignIn } = await open();
  await user.press(screen.getByRole('button', { name: 'Sign in with email' }));
  await user.type(screen.getByLabelText('Email address'), 'other@example.test');
  expect(await screen.findByText(/can't reach those groups again/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Send code' }));
  expect(emailSignIn.start).toHaveBeenCalledWith('other@example.test', 'human-tok');
  await user.type(await screen.findByLabelText('6-digit code'), '123456');
  await user.press(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct'));
  expect(onClose).toHaveBeenCalled();
  expect(await groups(h)).toEqual([]);
  expect(mockCredentials).toMatchObject({ current: 'acct', staged: null });
});

test('a wrong code says so and keeps everything', async () => {
  const { h, user, adopt, emailSignIn } = await open();
  emailSignIn.verify.mockRejectedValue(Object.assign(new Error('x'), { code: 'unauthenticated', details: { code: 'AUTH_REQUIRED' } }));
  await user.press(screen.getByRole('button', { name: 'Sign in with email' }));
  await enterEmailAndCode(user, 'other@example.test', '000000', 'Sign in');
  expect(await screen.findByText("That code isn't valid or has expired. Request a new one.")).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect(await groups(h)).toEqual([{ group_id: 'g1' }]);
  expect(mockCredentials.current).toBe('u1');
});

test('an account that already has email sign-in is not offered a second sign-in or code recovery', async () => {
  await open({ email: 'me@example.test', providers: ['email'] });
  expect(await screen.findByText(/sign in at monisplit.com with me@example.test/)).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Sign in with email' })).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Recover my groups with a code' })).not.toBeOnTheScreen();
});

test('2.7: an account with email sign-in is told to sign in on the web with it, with no link code offered', async () => {
  await open({ email: 'me@example.test', providers: ['email'] });
  expect(await screen.findByText('To use MoniSplit on the web, sign in at monisplit.com with me@example.test.')).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'Use MoniSplit on the web' })).not.toBeOnTheScreen();
});

test('2.7: a link code refused because codes are retired points to adding email sign-in', async () => {
  const { user, call } = await open();
  call.mockImplementationOnce(async () => { throw err('USE_EMAIL_SIGN_IN'); });
  await user.press(await screen.findByRole('button', { name: 'Use MoniSplit on the web' }));
  expect(await screen.findByText('Add email sign-in above, then sign in at monisplit.com with that address.')).toBeOnTheScreen();
});

test('review 11-07: when erasing local data fails after the code was accepted, Try again finishes without a second verify', async () => {
  const { h, user, adopt, onClose, emailSignIn } = await open();
  mockClearPayHandles.mockImplementationOnce(() => Promise.reject(new Error('storage full')));
  await user.press(screen.getByRole('button', { name: 'Sign in with email' }));
  await enterEmailAndCode(user, 'other@example.test', '123456', 'Sign in');
  expect(await screen.findByText(/so you weren't switched/)).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect(mockCredentials).toMatchObject({ current: 'u1', staged: 'acct' });
  expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeOnTheScreen();

  await user.press(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(adopt).toHaveBeenCalledWith('acct'));
  expect(emailSignIn.verify).toHaveBeenCalledTimes(1); // the used code is never sent again
  expect(onClose).toHaveBeenCalled();
  expect(await groups(h)).toEqual([]);
  expect(mockCredentials).toMatchObject({ current: 'acct', staged: null });
});
