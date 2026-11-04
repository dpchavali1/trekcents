import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const repaid = { ...lunch, expenseId: 'r1', description: 'Repayment', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], convertedGroupAmountMinor: 500, originalAmountMinor: 500, categoryId: 'settlement', categorySource: 'USER', revision: 2 };
const feedOf = (...items: unknown[]) => ({ items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, ...items.map((doc, i) => ({ seq: 4 + i, entityType: 'expense', doc }))], nextSeq: 3 + items.length, hasMore: false });

let feed = feedOf(lunch);
type Call = { name: string; body: any };
function mockApi(role: string, onCall: (c: Call) => Response = () => ok({ revision: 1 })) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && ['v2ListInvites', 'v2ListMembers', 'v2ListRequests', 'v2ListGuestLinks', 'v2ListSettlementRequests'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c); }
    return json(404, {});
  }));
  return calls;
}
const open = async (tab = 'expenses') => {
  window.location.hash = `#${tab}`;
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { setLanguage('en'); clearStores(); feed = feedOf(lunch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('mark as paid', () => {
  it('asks first, then sends a repayment expense and says so', async () => {
    const calls = mockApi('editor', () => ok({ revision: 1, doc: { ...repaid } }));
    await open('overview');
    expect(await screen.findByText('B pays A ₹5.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    expect(calls).toHaveLength(0);
    expect(screen.getByText(/Record that B paid A ₹5.00/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText('Recorded: B paid A ₹5.00.')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'v2CreateExpense', body: { groupId: 'g1', expense: {
      payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], categoryId: 'settlement',
      originalAmountMinor: 500, convertedGroupAmountMinor: 500, rateSource: 'SAME_CURRENCY', rateToGroupCurrency: '1',
    } } });
  });

  it('cancel sends nothing', async () => {
    const calls = mockApi('editor');
    await open('overview');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls).toHaveLength(0);
    expect(screen.queryByText(/Record that/)).toBeNull();
  });

  it('a failure says so and can be retried with the same operation', async () => {
    let n = 0;
    const calls = mockApi('editor', () => (++n === 1 ? json(503, { error: { details: {} } }) : ok({ revision: 1 })));
    await open('overview');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not save/);
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText('Recorded: B paid A ₹5.00.')).toBeInTheDocument();
    expect(calls[1].body).toEqual(calls[0].body);
  });

  it('viewers see the suggestion but no button', async () => {
    mockApi('viewer');
    await open('overview');
    await screen.findByText('B pays A ₹5.00');
    expect(screen.queryByRole('button', { name: /Mark as paid/ })).toBeNull();
  });
});

describe('recorded payments', () => {
  beforeEach(() => { feed = feedOf(lunch, repaid); });

  it('settle the balance, are not spending, and read as who paid whom', async () => {
    mockApi('editor');
    await open();
    expect(await screen.findByText('Everyone is settled up.')).toBeInTheDocument();
    expect(screen.getByText('Group total').nextSibling).toHaveTextContent('₹10.00');
    const list = screen.getByRole('region', { name: 'Expense list' });
    expect(within(list).getByText('B paid A')).toBeInTheDocument();
    expect(within(list).getAllByRole('button', { name: /^Edit/ })).toHaveLength(1);
  });

  it('can be deleted after a confirmation, using the stored revision', async () => {
    const calls = mockApi('editor');
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete payment: B paid A' }));
    expect(calls).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Delete payment' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ name: 'v2DeleteExpense', body: { groupId: 'g1', expenseId: 'r1', expectedRevision: 2 } });
  });
});
