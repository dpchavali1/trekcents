import { makeApp } from './testApp';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import { DeletionPendingGate } from '../../src/features/app/DeletionPendingGate';
import { ErasePendingGate } from '../../src/features/app/ErasePendingGate';
import { beginDeletion } from '../../src/data/wipe';
import { armFault } from '../../src/data/faultSwitch';
import { SettingsSheet } from '../../src/features/settings/SettingsSheet';

// Review 2026-11-08 #4: after the server deleted the account, a failed local erase must not leave the app running as
// that account or showing its data; only the erase is retried, never the deletion.
const mockClearPayHandles = jest.fn<Promise<void>, []>();
jest.mock('../../src/features/settings/payHandles', () => ({
  ...jest.requireActual('../../src/features/settings/payHandles'),
  clearPayHandles: () => mockClearPayHandles(),
}));
beforeEach(() => { mockClearPayHandles.mockReset(); mockClearPayHandles.mockResolvedValue(undefined); armFault('erase', 0); });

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

// Hardening step 5: the dev-only fault switch lets a device run "server deletion succeeds but local erase fails"
// (docs/DEVICE_QA_CHECKLIST.md section 7) without a mock: armed from Settings, it fails the next N erases for real.
test('the dev fault switch, armed in Settings, fails the next two erases and then lets go', async () => {
  const h = await makeApp();
  const dropUid = jest.fn(); const setEraseFailed = jest.fn();
  Object.assign(h.app, { dropUid, setEraseFailed });
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: true, value: { ownerless: null } });
  const user = userEvent.setup();
  await render(<ErasePendingGate><SettingsSheet onClose={jest.fn()} /><Text>private home</Text></ErasePendingGate>, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-data'));
  await user.press(screen.getByTestId('dev-fault-erase'));
  await user.press(screen.getByTestId('dev-fault-erase'));
  expect(screen.getByTestId('dev-fault-erase')).toHaveTextContent(/Fail next 2 erases/);
  await user.press(screen.getByRole('button', { name: 'Back' }));
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Delete my account' }));
  await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
  await user.press(screen.getByRole('button', { name: 'Delete account' }));

  expect(await screen.findByTestId('erase-pending-gate')).toBeOnTheScreen();
  expect(setEraseFailed).toHaveBeenLastCalledWith(true);
  await user.press(screen.getByTestId('erase-pending-retry'));
  expect(await screen.findByText(/Still couldn't erase it/)).toBeOnTheScreen();
  await user.press(screen.getByTestId('erase-pending-retry'));
  await waitFor(() => expect(screen.queryByTestId('erase-pending-gate')).toBeNull());
  expect(h.app.actions.deleteAccount).toHaveBeenCalledTimes(1);
  expect(mockClearPayHandles).toHaveBeenCalledTimes(1); // only the erase that got past the switch reached storage
});

// Open item 4: the erase failed at launch (AppDataProvider's boot), so the app starts gated instead of on the Boot error
// screen, and the gate retries the launch step (which keeps a staged recovery), not a reset.
test('an erase that failed at launch opens on the erase screen and retries the launch step', async () => {
  const h = await makeApp();
  const retryErase = jest.fn().mockRejectedValueOnce(new Error('disk')).mockResolvedValue(undefined);
  Object.assign(h.app, { eraseFailed: true, retryErase });
  const user = userEvent.setup();
  await render(<ErasePendingGate><Text>private home</Text></ErasePendingGate>, { wrapper: h.wrapper });
  expect(screen.getByTestId('erase-pending-gate')).toBeOnTheScreen();
  expect(screen.queryByText('private home')).toBeNull();
  await user.press(screen.getByTestId('erase-pending-retry'));
  expect(await screen.findByText(/Still couldn't erase it/)).toBeOnTheScreen();
  await user.press(screen.getByTestId('erase-pending-retry'));
  expect(await screen.findByText('private home')).toBeOnTheScreen();
  expect(retryErase).toHaveBeenCalledTimes(2);
  expect(mockClearPayHandles).not.toHaveBeenCalled(); // no reset of its own: the launch step does the erasing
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

// Hardening step 4: the app was killed (or the connection dropped) after asking the server to delete the account.
const count = async (h: Awaited<ReturnType<typeof makeApp>>, table: string) =>
  (await h.db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`, []))!.n;
const deleting = (h: Awaited<ReturnType<typeof makeApp>>) => h.db.getFirstAsync("SELECT value FROM profile WHERE key = 'deleting'", []);
const gated = (h: Awaited<ReturnType<typeof makeApp>>) =>
  render(<ErasePendingGate><DeletionPendingGate><Text>private home</Text></DeletionPendingGate></ErasePendingGate>, { wrapper: h.wrapper });

test('relaunch after a kill mid-deletion: the gate asks again, AUTH_REQUIRED means it was deleted, and the phone is erased', async () => {
  const h = await makeApp();
  await beginDeletion(h.db, h.app.uid, ['g9']);
  const dropUid = jest.fn();
  Object.assign(h.app, { dropUid, deletionPending: true });
  let answer!: (r: unknown) => void;
  h.app.actions.deleteAccount = jest.fn(() => new Promise((res) => { answer = res; })) as never;
  await gated(h);
  expect(screen.getByTestId('deletion-pending-gate')).toBeOnTheScreen();
  expect(screen.queryByText('private home')).toBeNull();
  await act(async () => answer({ ok: false, code: 'AUTH_REQUIRED' }));
  await waitFor(() => expect(screen.queryByTestId('deletion-pending-gate')).toBeNull());
  expect(h.app.actions.deleteAccount).toHaveBeenCalledWith(['g9']);
  expect(dropUid).toHaveBeenCalled();
  expect(await count(h, 'groups')).toBe(0);
  expect(await deleting(h)).toBeNull();
  expect(screen.queryByTestId('erase-pending-gate')).toBeNull();
});

// Review of #136, P1: Delete was left pending, then the person signed in as another account by email. The old request
// ends with no answer, so Settings raises the gate, now as the new account. It must not ask the server to delete it.
test('a pending deletion from the previous account is dropped, never sent as the account now signed in', async () => {
  const h = await makeApp();
  await beginDeletion(h.db, 'previous-account', ['g9']);
  Object.assign(h.app, { deletionPending: true });
  const setDeletionPending = jest.fn((v: boolean) => { h.app.deletionPending = v; });
  Object.assign(h.app, { setDeletionPending });
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: true, value: { ownerless: null } });
  await gated(h);
  await waitFor(() => expect(setDeletionPending).toHaveBeenLastCalledWith(false));
  expect(h.app.actions.deleteAccount).not.toHaveBeenCalled();
  expect(await deleting(h)).toBeNull();
  expect(await count(h, 'groups')).toBeGreaterThan(0);
});

test('relaunch while offline: nothing private opens; keeping the account drops the deletion and keeps the data', async () => {
  const h = await makeApp();
  await beginDeletion(h.db, h.app.uid, []);
  Object.assign(h.app, { deletionPending: true });
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: false, code: 'OFFLINE' });
  const user = userEvent.setup();
  await gated(h);
  expect(await screen.findByText(/Couldn't reach MoniSplit/)).toBeOnTheScreen();
  expect(screen.queryByText('private home')).toBeNull();
  await user.press(screen.getByTestId('deletion-pending-keep'));
  expect(await screen.findByText('private home')).toBeOnTheScreen();
  expect(await deleting(h)).toBeNull();
  expect(await count(h, 'groups')).toBeGreaterThan(0);
});

test('relaunch where the server refuses (balance not zero): nothing is erased and the person is told', async () => {
  const h = await makeApp();
  await beginDeletion(h.db, h.app.uid, []);
  Object.assign(h.app, { deletionPending: true });
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: false, code: 'BALANCE_NOT_ZERO' });
  const user = userEvent.setup();
  await gated(h);
  expect(await screen.findByText("Your account wasn't deleted")).toBeOnTheScreen();
  await user.press(screen.getByTestId('deletion-pending-continue'));
  expect(await screen.findByText('private home')).toBeOnTheScreen();
  expect(await count(h, 'groups')).toBeGreaterThan(0);
});

test('Delete in Settings with no answer goes straight to the gate instead of back to the account', async () => {
  const h = await makeApp();
  h.app.actions.deleteAccount = jest.fn().mockResolvedValue({ ok: false, code: 'OFFLINE' });
  const user = userEvent.setup();
  await render(<DeletionPendingGate><SettingsSheet onClose={jest.fn()} /><Text>private home</Text></DeletionPendingGate>, { wrapper: h.wrapper });
  await user.press(screen.getByTestId('settings-account'));
  await user.press(screen.getByRole('button', { name: 'Delete my account' }));
  await user.type(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
  await user.press(screen.getByRole('button', { name: 'Delete account' }));
  expect(await screen.findByTestId('deletion-pending-gate')).toBeOnTheScreen();
  expect(screen.queryByText('private home')).toBeNull();
  expect(await deleting(h)).not.toBeNull();
});
