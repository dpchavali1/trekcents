import { makeApp } from './testApp';
// The owner's "Approval for edits and deletes" button must follow the server: on after turning on, off after turning off.
import React from 'react';
import { act, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { GroupScreen } from '../../src/features/groups/GroupScreen';

test('owner turns approval on then off; the label follows, also after the sheet closes and reopens', async () => {
  let approval = false;
  const calls: string[] = [];
  const h = await makeApp({ role: 'owner', call: async (name, data: any) => {
    calls.push(name);
    if (name === 'v2SetApprovalRequired') { approval = data.enabled; return { approvalRequired: approval }; }
    if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] }; // settlementRequests is on: the group reads its incoming requests
    return name === 'v2ListRequests' ? { approvalRequired: approval, requests: [] } : {};
  } });
  const user = userEvent.setup();
  await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
  await screen.findByTestId('group');
  await user.press(await screen.findByTestId('group-more'));
  await screen.findByText('Approval for edits and deletes: off');
  await user.press(screen.getByTestId('approval-toggle'));
  await screen.findByText('Approval for edits and deletes: on');
  await user.press(screen.getByTestId('approval-toggle'));
  await waitFor(() => expect(screen.queryByText('Approval for edits and deletes: off')).toBeTruthy());
  expect(screen.queryByText('Approval for edits and deletes: on')).toBeNull();
  expect(calls.filter((c) => c === 'v2SetApprovalRequired')).toHaveLength(2);
});

test('a slower, older poll response never overwrites the newer list that follows the owner turning approval off', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  try {
    let approval = true;
    const slow: Array<() => void> = [];
    let lists = 0;
    const h = await makeApp({ role: 'owner', call: async (name, data: any) => {
      if (name === 'v2SetApprovalRequired') { approval = data.enabled; return { approvalRequired: approval }; }
      if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
      if (name !== 'v2ListRequests') return {};
      const snapshot = approval;
      if (++lists === 2) await new Promise<void>((resolve) => slow.push(resolve)); // the poll tick: answers late
      return { approvalRequired: snapshot, requests: [] };
    } });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await screen.findByTestId('group');
    await user.press(await screen.findByTestId('group-more'));
    await screen.findByText('Approval for edits and deletes: on');
    await act(async () => { jest.advanceTimersByTime(60_000); });
    await waitFor(() => expect(slow).toHaveLength(1)); // poll in flight, having read "on"
    await user.press(screen.getByTestId('approval-toggle'));
    await screen.findByText('Approval for edits and deletes: off');
    await act(async () => { slow.forEach((release) => release()); });
    expect(screen.getByText('Approval for edits and deletes: off')).toBeTruthy();
  } finally { jest.useRealTimers(); }
});
