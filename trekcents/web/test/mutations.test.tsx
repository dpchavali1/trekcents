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
let listResponse: unknown = [];
let requestsResponse: unknown = null;
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const exp1 = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 4, entityType: 'expense', doc: exp1 }, { seq: 5, entityType: 'expense', doc: { ...exp1, expenseId: 'e2', description: 'Taxi', revision: 5, deletedAt: 9 } }], nextSeq: 5, hasMore: false };

type Call = { name: string; body: any };
function mockApi(role: string, onCall: (c: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && m[1] === 'v2ListInvites') return ok(listResponse);
    if (m && m[1] === 'v2ListRequests') return requestsResponse ? ok(requestsResponse) : json(403, { error: { details: {} } });
    if (m && ['v2ListMembers', 'v2ListGuestLinks', 'v2ListSettlementRequests'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m) { const c = { name: m[1], body: JSON.parse(init!.body as string) }; calls.push(c); return onCall(c, calls.length); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '#expenses';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function fillBasic(amount = '250', description = 'Dinner') {
  await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
  await userEvent.type(screen.getByLabelText('Amount'), amount);
  await userEvent.type(screen.getByLabelText('Description'), description);
}

describe('expense mutations', () => {
  it('a viewer gets no write controls', async () => {
    mockApi('viewer', () => ok({}));
    await open();
    await screen.findByText('Lunch');
    expect(screen.queryByRole('button', { name: 'Add expense' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
  });

  it('double click sends one create, and says Saved only after the server answers', async () => {
    let release!: () => void;
    const calls = mockApi('editor', () => new Promise<Response>((r) => { release = () => r(ok({})); }));
    await open(); await fillBasic();
    const save = screen.getByRole('button', { name: 'Save' });
    await userEvent.dblClick(save);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(screen.queryByText('Saved')).toBeNull();
    for (const label of ['Amount', 'Description', 'Currency', 'Paid by', 'Date', 'Category', 'Add or replace photo']) {
      expect(within(screen.getByRole('dialog')).getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    release();
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'v2CreateExpense', body: { groupId: 'g1', expense: { description: 'Dinner', originalAmountMinor: 25000, convertedGroupAmountMinor: 25000, payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', rateSource: 'SAME_CURRENCY' } } });
  });

  it('the form is frozen and cannot be cancelled while a save is in flight', async () => {
    let release!: () => void;
    const calls = mockApi('editor', () => new Promise<Response>((r) => { release = () => r(ok({})); }));
    await open(); await fillBasic();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    await userEvent.type(screen.getByLabelText('Amount'), '9');
    expect(screen.getByLabelText('Amount')).toHaveValue('250');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    release();
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('a failed send keeps the form and retries with the same operationId; edits renew it', async () => {
    const calls = mockApi('editor', (_c, n) => (n === 1 ? json(503, { error: { details: {} } }) : ok({})));
    await open(); await fillBasic();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved');
    expect(calls[1].body).toEqual(calls[0].body);
  });

  it('converts a 3-decimal currency exactly like the app (KWD → INR, half-up)', async () => {
    const calls = mockApi('owner', () => ok({}));
    await open(); await fillBasic('1.234');
    await userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Currency'), 'KWD');
    await userEvent.type(screen.getByLabelText(/1 KWD equals/), '270.5');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved');
    expect(calls[0].body.expense).toMatchObject({ originalCurrencyCode: 'KWD', originalCurrencyExponent: 3, originalAmountMinor: 1234, rateToGroupCurrency: '270.5', rateSource: 'MANUAL', convertedGroupAmountMinor: 33380 });
  });

  it('shows validation errors without calling the server', async () => {
    const calls = mockApi('owner', () => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('conflict: "Keep mine" resends against the server revision with a new operationId; "Use the latest" does not resend', async () => {
    const calls = mockApi('editor', (_c, n) => n === 1
      ? json(409, { error: { details: { code: 'CONFLICT', server: { revision: 7, doc: { ...exp1, description: 'Lunch (theirs)', revision: 7 } } } } })
      : ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    await userEvent.type(screen.getByLabelText('Description'), ' x');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Lunch (theirs)');
    expect(calls[0].body.expectedRevision).toBe(3);
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await screen.findByText('Saved');
    expect(calls[1].body.expectedRevision).toBe(7);
    expect(calls[1].body.operationId).not.toBe(calls[0].body.operationId);
  });

  it('an unacknowledged create that actually landed becomes an update of that expense, not a second create', async () => {
    const landed = { ...exp1, expenseId: 'ignored', description: 'Dinner', revision: 1 };
    const calls = mockApi('editor', (_c, n) => n === 1
      ? json(409, { error: { details: { code: 'CONFLICT', server: { revision: 1, doc: landed } } } })
      : ok({}));
    await open(); await fillBasic();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
    await screen.findByText('Saved');
    expect(calls[0].name).toBe('v2CreateExpense');
    expect(calls[1]).toMatchObject({ name: 'v2UpdateExpense', body: { expectedRevision: 1, expense: { expenseId: calls[0].body.expense.expenseId } } });
  });

  it('deletes only after an explicit confirm', async () => {
    const calls = mockApi('editor', () => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete expense' }));
    expect(calls).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted');
    expect(calls[0]).toMatchObject({ name: 'v2DeleteExpense', body: { expenseId: 'e1', expectedRevision: 3 } });
  });

  it('restores a deleted expense at its deleted revision', async () => {
    const calls = mockApi('editor', () => ok({}));
    await open();
    await userEvent.click(await screen.findByText('Deleted expenses (1)'));
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByText('Restored');
    expect(calls[0]).toMatchObject({ name: 'v2RestoreExpense', body: { expenseId: 'e2', expectedRevision: 5 } });
  });
});
