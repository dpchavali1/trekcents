// Identity isolation 2.6: a device-only account asked to add email sign-in when creating a group is refused.
import { makeApp } from './testApp';
import { render, screen, userEvent } from '@testing-library/react-native';
import React from 'react';
import { CreateGroupSheet } from '../../src/features/groups/CreateGroupSheet';

const err = (code: string) => Object.assign(new Error(code), { code: 'failed-precondition', details: { code } });

test('creating a group without a sign-in method points to Account and recovery, and nothing is created', async () => {
  const call = jest.fn(async (name: string, _data?: unknown) => { throw err(name === 'v2CreateGroup' ? 'SIGN_IN_REQUIRED' : 'INVALID_ARGUMENT'); });
  const h = await makeApp({ call });
  const onCreated = jest.fn();
  const user = userEvent.setup();
  await render(<CreateGroupSheet visible onClose={jest.fn()} onCreated={onCreated} />, { wrapper: h.wrapper });
  await user.type(screen.getByTestId('group-name'), 'Goa');
  await user.type(screen.getByTestId('person-0'), 'Asha');
  await user.type(screen.getByTestId('person-1'), 'Bala');
  await user.press(screen.getByTestId('create-group-submit'));
  expect(await screen.findByText(/needs email sign-in\. Add it in Settings, under Account and recovery/)).toBeOnTheScreen();
  expect(call).toHaveBeenCalledWith('v2CreateGroup', expect.anything());
  expect(onCreated).not.toHaveBeenCalled();
});
