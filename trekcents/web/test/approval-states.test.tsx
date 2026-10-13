// Worker security changes: payments that wait for the receiver, new request kinds, closed requests, balance-blocked linking.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';
import { Requests } from '../src/routes/Requests';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const wait = (extra: object = {}) => json(412, { error: { status: 'failed-precondition', details: { code: 'APPROVAL_REQUIRED', requestId: 'rq1', ...extra } } });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const feedOf = (...items: unknown[]) => ({ items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, ...items.map((doc, i) => ({ seq: 4 + i, entityType: 'expense', doc }))], nextSeq: 3 + items.length, hasMore: false });
let feed = feedOf(lunch);
let requests: unknown = () => json(403, { error: { details: {} } });
const calls: { name: string; body: any }[] = [];
function mockApi(onCall: (name: string) => Response) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'editor', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && m[1] === 'v2ListRequests') return (requests as () => Response)();
    if (m && ['v2ListInvites', 'v2ListMembers'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return onCall(m[1]); }
    return json(404, {});
  }));
}
const openGroup = async () => { render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>); await screen.findByText('Goa'); };
beforeEach(() => { setLanguage('en'); clearStores(); feed = feedOf(lunch); requests = () => json(403, { error: { details: {} } }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('payment awaiting the receiver', () => {
  it('create: not saved, names the receiver, sends once, and does not offer a retry', async () => {
    mockApi(() => wait());
    await openGroup();
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText('Waiting for A to confirm. It is not recorded yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Recorded:/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('refreshes and says so when the request resolves', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    mockApi(() => wait());
    await openGroup();
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await screen.findByText(/Waiting for A to confirm/);
    requests = () => ok({ approvalRequired: true, requests: [{ requestId: 'rq1', kind: 'EXPENSE_CREATE', groupId: 'g1', requestedBy: 'u1', subjectId: 'payment',
      status: 'approved', payload: { summary: { description: 'Repayment', amountMinor: 500, expenseDate: '2026-02-01' } }, votes: [] }] });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    vi.useRealTimers();
    await waitFor(() => expect(screen.queryByText(/Waiting for A to confirm/)).toBeNull());
    expect(screen.getByText('Confirmed. Balances are updated.')).toBeInTheDocument();
  }, 20_000);

  it('restore: shows awaiting instead of "Restored"', async () => {
    const repaid = { ...lunch, expenseId: 'r1', description: 'Repayment', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], categoryId: 'settlement', deletedAt: 5 };
    feed = feedOf(lunch, repaid);
    mockApi(() => wait());
    await openGroup();
    await userEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('Waiting for A to confirm. It is not recorded yet.')).toBeInTheDocument();
    expect(screen.queryByText('Restored')).toBeNull();
    expect(calls.map((c) => c.name)).toEqual(['v2RestoreExpense']);
  });

  it('delete without a request id falls back to a change request and waits for the receiver', async () => {
    const repaid = { ...lunch, expenseId: 'r1', description: 'Repayment', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], categoryId: 'settlement', convertedGroupAmountMinor: 500, originalAmountMinor: 500 };
    feed = feedOf(lunch, repaid);
    mockApi((name) => name === 'v2DeleteExpense' ? json(412, { error: { details: { code: 'APPROVAL_REQUIRED' } } }) : ok({ requestId: 'rq9' }));
    await openGroup();
    await userEvent.click(await screen.findByRole('button', { name: /Delete payment:/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete payment' }));
    expect(await screen.findByText('Waiting for A to confirm removing this payment.')).toBeInTheDocument();
    expect(calls.map((c) => c.name)).toEqual(['v2DeleteExpense', 'v2RequestExpenseChange']);
  });
});

describe('new request kinds', () => {
  const base = { groupId: 'g1', requestedBy: 'u2', status: 'pending', createdAt: 1, expiresAt: 9999999999999, votes: [{ uid: 'u1', vote: null }, { uid: 'u2', vote: 'approve' }] };
  const show = (list: object[]) => {
    requests = () => ok({ approvalRequired: true, requests: list.map((r) => ({ ...base, ...r })) });
    mockApi(() => ok({}));
    render(<Requests groupId="g1" uid="u1" currency="INR" nameOf={(x) => x} isOwner={false} onChanged={() => {}} />);
  };
  const summary = { description: 'Repayment', amountMinor: 500, expenseDate: '2026-02-01' };
  it('refreshes on focus so incoming approvals appear without reloading the group', async () => {
    show([]);
    await screen.findByText('No requests.');
    requests = () => ok({ approvalRequired: true, requests: [{ ...base, requestId: 'incoming', kind: 'EXPENSE_CREATE',
      subjectId: 'payment', payload: { summary } }] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByRole('button', { name: 'Approve: Confirm payment: Repayment (₹5.00).' })).toBeInTheDocument();
  });
  it('renders create and restore (no review block) with approve/reject', async () => {
    show([
      { requestId: 'c1', kind: 'EXPENSE_CREATE', subjectId: 'e1', payload: { expense: { description: 'Repayment' }, summary, bound: {}, threshold: 'all' } },
      { requestId: 'r1', kind: 'EXPENSE_RESTORE', subjectId: 'e2', payload: { expenseId: 'e2', expectedRevision: 2, summary, bound: {}, threshold: 'all' } },
    ]);
    expect(await screen.findByText('Confirm payment: Repayment (₹5.00).')).toBeInTheDocument();
    expect(screen.getByText('Restore expense: Repayment (₹5.00).')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Approve:/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Reject:/ })).toHaveLength(2);
  });
  it('a closed request is a calm notice, not an error', async () => {
    requests = () => ok({ approvalRequired: true, requests: [{ ...base, requestId: 'c1', kind: 'EXPENSE_CREATE', subjectId: 'e1', payload: { summary } }] });
    mockApi(() => json(412, { error: { details: { code: 'REQUEST_CLOSED' } } }));
    const changed = vi.fn();
    render(<Requests groupId="g1" uid="u1" currency="INR" nameOf={(x) => x} isOwner={false} onChanged={changed} />);
    await userEvent.click(await screen.findByRole('button', { name: /^Approve:/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('That request is no longer active.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(changed).toHaveBeenCalled();
  });
});

describe('link blocked by a balance', () => {
  it('tells the user to settle first, with the amount, and keeps the form', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return ok({ uid: 'w', email: 'a@b.co', csrfToken: 'tok' });
      if (url === '/api/v1/auth/link') return json(412, { error: { details: { code: 'BALANCE_NOT_ZERO', balanceMinor: -123450 } } });
      return json(404, {});
    }));
    render(<SessionProvider><RouterProvider router={createTestRouter('/link')} /></SessionProvider>);
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '12345678');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Settle the balance \(1,234\.50\) in the shared group first/);
    expect(alert).toHaveTextContent(/code was not used/);
  });
  it('formats the amount in the group currency when the server names it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return ok({ uid: 'w', email: 'a@b.co', csrfToken: 'tok' });
      if (url === '/api/v1/auth/link') return json(412, { error: { details: { code: 'BALANCE_NOT_ZERO', balanceMinor: -123450, currencyCode: 'INR' } } });
      return json(404, {});
    }));
    render(<SessionProvider><RouterProvider router={createTestRouter('/link')} /></SessionProvider>);
    await userEvent.type(await screen.findByLabelText('8-digit code from your phone'), '12345678');
    await userEvent.click(screen.getByRole('button', { name: 'Link my phone' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Settle the balance \(₹1,234\.50\) in the shared group first/);
  });
});
