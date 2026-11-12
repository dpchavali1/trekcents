// Regressions for findings #3–#6 of the 2026-11-06 review (docs/APP_REVIEW_2026-11-06.md).
import { makeApp } from './testApp';
import { expenseInput } from '../data/harness';
import { render, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { GroupScreen } from '../../src/features/groups/GroupScreen';
import { HomeScreen } from '../../src/features/groups/HomeScreen';
import { shareTripPdf } from '../../src/features/dashboard/tripPdf';
import { light } from '../../src/theme/tokens';

jest.mock('../../src/features/dashboard/tripPdf', () => ({ shareTripPdf: jest.fn() }));

// The background a Notice paints behind this text.
function noticeBackground(text: string | RegExp) {
  let node: any = screen.getByText(text);
  while (node && !(node.props?.style && !Array.isArray(node.props.style) && node.props.style.backgroundColor && node.props.accessibilityLiveRegion)) node = node.parent;
  return node?.props.style.backgroundColor as string | undefined;
}
const { goodBg: GOOD_BG, badBg: BAD_BG } = light;

describe('#3 a payment is not shown as done before the receiver confirms it', () => {
  test('recording a payment for a request saves it on this phone, says who has to confirm, and keeps the request', async () => {
    // An editor records it; A hasn't joined, so a group owner confirms in A's place (worker policy.ts paymentConsent).
    const h = await makeApp({ role: 'editor', call: async (name) => {
      if (name === 'v2ListSettlementRequests') return { incoming: [{ requestId: 'r1', groupId: 'g1', fromParticipantId: 'b', toParticipantId: 'a', amountMinor: 500, currencyCode: 'INR', status: 'pending', createdAt: 0 }], sent: [] };
      if (name === 'v2CreateExpense') return new Promise(() => undefined); // offline: the payment never reaches the server
      return name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : {};
    } });
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 500
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });

    await user.press(await screen.findByTestId('request-act-r1'));
    expect(screen.getByText("B paid A ₹5.00. A hasn't joined, so a group owner has to confirm it before balances change. You can undo it right after.")).toBeOnTheScreen();
    await user.press(within(screen.getByTestId('confirm-repayment')).getByRole('button', { name: 'Record payment' }));

    expect(await screen.findByText("Saved on this phone: B paid A ₹5.00. A hasn't joined, so a group owner has to confirm it before it counts.")).toBeOnTheScreen();
    expect(screen.queryByText(/^Recorded:/)).not.toBeOnTheScreen();
    expect(screen.getByText('A asked for ₹5.00. You recorded a payment for it; A has to confirm it before the request closes.')).toBeOnTheScreen();
    expect(screen.queryByTestId('request-act-r1')).not.toBeOnTheScreen(); // no second payment for the same request
    expect(screen.getByTestId('request-dismiss-r1')).toBeOnTheScreen();
    h.db.kill();
  });
});

describe('#4 Home search does not change where a bill can be scanned into', () => {
  test('a search matching nothing still offers every editable group, and view-only groups explain themselves', async () => {
    const h = await makeApp({ role: 'owner' });
    for (const id of ['g2', 'g3', 'g4', 'g5']) {
      await h.app.repo.upsertServerGroup(id, {
        schemaVersion: 2, name: `Trip ${id}`, groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'Asia/Kolkata',
        accountingStartDate: '2026-01-01', createdAt: 0, createdByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1',
      });
      await h.app.groups.upsertMembership('u1', id, id === 'g5' ? 'viewer' : 'editor', false);
    }
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await user.type(await screen.findByTestId('group-search'), 'zzz');
    await user.press(screen.getByTestId('capture'));
    for (const id of ['g1', 'g2', 'g3', 'g4']) expect(screen.getByTestId(`capture-dest-${id}`)).toBeOnTheScreen();
    expect(screen.queryByTestId('capture-dest-g5')).not.toBeOnTheScreen();
    expect(screen.queryByText('Create or join a group first, then you can add an expense to it.')).not.toBeOnTheScreen();
    h.db.kill();
  });

  test('with only view-only groups, Capture says so instead of asking to create one', async () => {
    const h = await makeApp({ role: 'viewer' });
    const user = userEvent.setup();
    await render(<HomeScreen />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('capture'));
    expect(screen.getByText('You can only view your groups, so there is none to add an expense to.')).toBeOnTheScreen();
    h.db.kill();
  });
});

describe('#5 a failed trip PDF says so and can be retried', () => {
  test('busy while it is made, an error and Try again when it fails, and nothing when it works', async () => {
    const share = shareTripPdf as jest.Mock;
    let fail!: (e: Error) => void;
    share.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce(undefined);
    const h = await makeApp();
    await h.app.repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('section-insights'));
    await user.press(screen.getByTestId('share-trip-pdf'));
    await user.press(screen.getByTestId('share-trip-pdf')); // a second tap while busy makes no second PDF
    expect(share).toHaveBeenCalledTimes(1);
    fail(new Error('printing failed'));
    expect(await screen.findByText("Couldn't make the group PDF. Try again.")).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText("Couldn't make the group PDF. Try again.")).not.toBeOnTheScreen());
    expect(share).toHaveBeenCalledTimes(2);
    h.db.kill();
  });
});

describe('#6 a failure never looks like a success', () => {
  test('a failed approval change shows in error colours, not success green', async () => {
    const h = await makeApp({ role: 'owner', call: async (name) => {
      if (name === 'v2SetApprovalRequired') throw Object.assign(new Error('x'), { code: 'permission-denied', details: { code: 'ROLE_FORBIDDEN' } });
      if (name === 'v2ListSettlementRequests') return { incoming: [], sent: [] };
      return name === 'v2ListRequests' ? { approvalRequired: false, requests: [] } : {};
    } });
    const user = userEvent.setup();
    await render(<GroupScreen groupId="g1" />, { wrapper: h.wrapper });
    await user.press(await screen.findByTestId('group-more'));
    await user.press(await screen.findByTestId('approval-toggle'));
    // Shown inside the More sheet, where the option was pressed, not under it (UX_REFRESH_PLAN phase 1).
    expect(await within(screen.getByTestId('group-more-sheet')).findByText(/^Couldn't change that/)).toBeOnTheScreen();
    expect(noticeBackground(/^Couldn't change that/)).toBe(BAD_BG);
    expect(noticeBackground(/^Couldn't change that/)).not.toBe(GOOD_BG);
    await user.press(screen.getByTestId('group-more-sheet-close'));
    expect(screen.queryByText(/^Couldn't change that/)).not.toBeOnTheScreen();
    h.db.kill();
  });
});
