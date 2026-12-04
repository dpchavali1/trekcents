// Sign-in first (decided 2026-10-16): the app root shows an email gate until the account has email sign-in.
import { makeApp, mockCloud, mockCredentials } from './testApp';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import { SignInGate, readEmailConfirmed } from '../../src/features/app/SignInGate';

type Methods = { email: string | null; providers: string[] };
const offline = () => { throw new Error('network'); };

async function open(opts: { methods?: Methods | (() => Methods); uid?: string | null; cloud?: boolean } = {}) {
  const h = await makeApp();
  if (opts.uid !== undefined) h.app.uid = opts.uid as string;
  if (opts.cloud === false) h.app.cloudConfigured = false;
  // Like the provider: the signed-in account becomes the app's account (the next changed() re-renders with it).
  const adopt = jest.fn((u: string) => { h.app.uid = u; });
  h.app.adoptUid = adopt;
  const methods = opts.methods ?? { email: null, providers: [] };
  const call = jest.fn(async (name: string, data?: unknown) => {
    if (name === 'v2GetSignInMethods') return typeof methods === 'function' ? methods() : methods;
    if (name === 'v2StartEmailEnroll') return { sent: true };
    if (name === 'v2VerifyEmailEnroll') return { email: (data as { email: string }).email };
    throw new Error(`unexpected ${name}`);
  });
  const emailSignIn = { start: jest.fn(async () => undefined), verify: jest.fn(async () => { mockCredentials.staged = 'acct'; return 'acct'; }) };
  mockCloud.call = call;
  mockCloud.emailSignIn = emailSignIn;
  const user = userEvent.setup();
  await render(<SignInGate><Text>Home screen</Text></SignInGate>, { wrapper: h.wrapper });
  return { h, user, adopt, call, emailSignIn };
}
type User = ReturnType<typeof userEvent.setup>;
async function enterEmailAndCode(user: User, email: string, confirm: string) {
  await user.type(screen.getByLabelText('Email address'), email);
  await user.press(screen.getByRole('button', { name: 'Send code' }));
  await user.type(await screen.findByLabelText('6-digit code'), '123456');
  await user.press(screen.getByRole('button', { name: confirm }));
}

// The link that opened the app (expo-linking): an invite link waits behind the gate.
let mockLinkUrl: string | null = null;
jest.mock('expo-linking', () => ({ useLinkingURL: () => mockLinkUrl }));
const realFetch = global.fetch;
beforeEach(() => { mockLinkUrl = null; global.fetch = realFetch; });
const INVITE = 'AbCdEfGhIjKlMnOpQrStUv';

beforeEach(() => AsyncStorage.clear());

test('a phone with no account must sign in with email before anything else, and no sample trip is offered', async () => {
  const { user, adopt, emailSignIn } = await open({ uid: null });
  expect(await screen.findByText('Sign in with email')).toBeOnTheScreen();
  expect(screen.queryByText('Home screen')).not.toBeOnTheScreen();
  expect(screen.queryByText(/sample trip/i)).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'I already use MoniSplit with an email' })).not.toBeOnTheScreen();
  await enterEmailAndCode(user, 'new@example.test', 'Sign in');
  expect(emailSignIn.start).toHaveBeenCalledWith('new@example.test', null);
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
  expect(adopt).toHaveBeenCalledWith('acct');
  expect(await readEmailConfirmed('acct')).toBe(true);
});

test('a device-only account adds email to its own account behind a gate it can’t dismiss, keeping every group', async () => {
  const { h, user, adopt, call } = await open();
  expect(await screen.findByText('Add email sign-in')).toBeOnTheScreen();
  expect(screen.queryByText('Home screen')).not.toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: /close|later|skip/i })).not.toBeOnTheScreen();
  await enterEmailAndCode(user, 'Me@Example.test', 'Add this email');
  expect(call).toHaveBeenCalledWith('v2VerifyEmailEnroll', { email: 'me@example.test', code: '123456' });
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
  expect(adopt).not.toHaveBeenCalled();
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([{ group_id: 'g1' }]);
  expect(await readEmailConfirmed('u1')).toBe(true);
});

test('an account that already has email opens straight away, and later launches open offline', async () => {
  await open({ methods: { email: 'me@example.test', providers: ['email'] } });
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
  screen.unmount();
  const { call } = await open({ methods: offline });
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
  expect(call).not.toHaveBeenCalled();
});

test('offline with the account unchecked: the gate stays up with a retry that opens once the server answers', async () => {
  let online = false;
  const { user } = await open({ methods: () => (online ? { email: 'me@example.test', providers: ['email'] } : offline()) });
  expect(await screen.findByText("Couldn't check your account. Connect to the internet and try again.")).toBeOnTheScreen();
  expect(screen.queryByText('Home screen')).not.toBeOnTheScreen();
  online = true;
  await user.press(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
});

test('a device-only account can sign in to the email account it already uses, warned that this phone’s groups are lost', async () => {
  const { h, user, adopt } = await open();
  await user.press(await screen.findByRole('button', { name: 'I already use MoniSplit with an email' }));
  await user.type(screen.getByLabelText('Email address'), 'other@example.test');
  expect(await screen.findByText(/can't reach those groups again/)).toBeOnTheScreen();
  await user.press(screen.getByRole('button', { name: 'Send code' }));
  await user.type(await screen.findByLabelText('6-digit code'), '123456');
  await user.press(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
  expect(adopt).toHaveBeenCalledWith('acct');
  expect(await h.db.getAllAsync('SELECT group_id FROM groups', [])).toEqual([]);
});

test('an invite link that opened the app names its group on the gate, from a signed-out lookup with the token in the body', async () => {
  mockLinkUrl = `monisplit://join/${INVITE}`;
  const fetchMock = jest.fn(async () => new Response(JSON.stringify({ data: { groupName: 'Flat 4B' } }), { status: 200 }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await open({ uid: null });
  expect(await screen.findByText("You're joining Flat 4B")).toBeOnTheScreen();
  expect(screen.getByText('Sign in first, then you can join.')).toBeOnTheScreen();
  expect(screen.getByText('Sign in with email')).toBeOnTheScreen();
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://api.example.test/v1/invites/name');
  expect(url).not.toContain(INVITE);
  expect(JSON.parse(init.body as string)).toEqual({ token: INVITE });
});

test('when the group name can’t be fetched, the gate still says there is an invite', async () => {
  mockLinkUrl = `https://monisplit.com/join/${INVITE}`;
  global.fetch = jest.fn(async () => new Response('{}', { status: 404 })) as unknown as typeof fetch;
  await open({ uid: null });
  expect(await screen.findByText("You've been invited to a group")).toBeOnTheScreen();
  expect(screen.queryByText(/You're joining/)).not.toBeOnTheScreen();
});

test('no invite link, no invite message and no lookup', async () => {
  mockLinkUrl = 'monisplit://scan';
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  await open({ uid: null });
  expect(await screen.findByText('Sign in with email')).toBeOnTheScreen();
  expect(screen.queryByTestId('sign-in-gate-invite')).not.toBeOnTheScreen();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('a build with no cloud has nothing to sign in to and is not gated', async () => {
  await open({ cloud: false, uid: null });
  expect(await screen.findByText('Home screen')).toBeOnTheScreen();
});
