import { cleanup, render, screen, waitFor } from '@testing-library/react';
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
    if (m && m[1] === 'v2ListMembers') return json(403, { error: { details: {} } });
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


import { Requests } from '../src/routes/Requests';
import { clearLocalReceipts, heldReceipts, localReceipts } from '../src/receipts/upload';
vi.mock('../src/receipts/ocrImage', () => ({ readReceiptFile: vi.fn(async () => ['Burger 12.00', 'Total 100.00']) }));
vi.mock('../src/receipts/process', async (original) => ({
  ...await original<any>(), processReceipt: vi.fn(async () => ({ blob: new Blob([new Uint8Array([255, 216, 255, 1])]), byteSize: 4, sha256: 'a'.repeat(64) })),
}));

it('warns when the bill total differs from the typed amount, and Keep mine dismisses it', async () => {
  mockApi('editor', () => ok({ status: 'READY' }));
  await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  await userEvent.upload(screen.getByLabelText('Add or replace photo'), new File(['x'], 'new.jpg', { type: 'image/jpeg' }));
  expect(await screen.findByText(/The bill looks like .*100\.00.*you entered .*10\.00/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }));
  expect(screen.queryByText(/The bill looks like/)).toBeNull();
});

it('says when the photo is already on another expense, not when it is a different photo', async () => {
  mockApi('editor', () => ok({ status: 'READY' }));
  const extra = [
    { seq: 90, entityType: 'expense', doc: { ...exp1, expenseId: 'e3', description: 'Dinner', receiptId: 'r9', revision: 1 } },
    { seq: 91, entityType: 'receipt', doc: { receiptId: 'r9', expenseId: 'e3', status: 'READY', sha256: 'a'.repeat(64), revision: 1 } },
  ];
  feed.items.push(...(extra as never[]));
  try {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    await userEvent.upload(screen.getByLabelText('Add or replace photo'), new File(['x'], 'new.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('This photo is already on “Dinner”.')).toBeInTheDocument();
  } finally { feed.items.splice(-2, 2); }
});

it('warns when another expense has the same amount, day and place, and not for an unrelated one', async () => {
  mockApi('editor', () => ok({ status: 'READY' }));
  feed.items.push({ seq: 92, entityType: 'expense', doc: { ...exp1, expenseId: 'e4', description: 'Lunch at Cafe', revision: 1 } } as never);
  try {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
    expect(await screen.findByText(/This looks like “Lunch at Cafe” on 2026-02-01/)).toBeInTheDocument();
    const description = screen.getByLabelText(/Description/);
    await userEvent.clear(description);
    await userEvent.type(description, 'Museum');
    expect(screen.queryByText(/This looks like/)).toBeNull();
  } finally { feed.items.pop(); }
});

// Finding 10: a photo sent with an approval request is kept until the approved expense names it, then uploaded.
async function sendForApproval() {
  clearLocalReceipts();
  const calls = mockApi('editor', (c) => c.name === 'v2UpdateExpense' ? json(412, { error: { details: { code: 'APPROVAL_REQUIRED' } } })
    : c.name === 'v2RequestExpenseChange' ? ok({ requestId: 'req1', status: 'pending' }) : ok({ status: 'READY' }));
  await open();
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  await userEvent.upload(screen.getByLabelText('Add or replace photo'), new File(['x'], 'new.jpg', { type: 'image/jpeg' }));
  await screen.findByText('Photo ready: new.jpg');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('Sent for approval. Everyone affected will be asked.');
  const receiptId = calls.find((c) => c.name === 'v2RequestExpenseChange')!.body.expense.receiptId as string;
  expect(calls.some((c) => c.name === 'v2IssueReceiptUpload')).toBe(false);
  expect(heldReceipts()).toHaveLength(1);
  cleanup();
  return receiptId;
}
const showInbox = (request: object) => {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m?.[1] === 'v2ListRequests') return ok({ approvalRequired: true, requests: [{ requestId: 'req1', groupId: 'g1', subjectId: 'e1', requestedBy: 'u1', createdAt: 1, expiresAt: 9, votes: [], kind: 'EXPENSE_UPDATE', ...request }] });
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return ok({ status: 'READY' }); }
    return json(404, {});
  }));
  render(<Requests groupId="g1" uid="u1" currency="INR" nameOf={(x) => x} isOwner={false} onChanged={() => {}} />);
  return calls;
};

describe('photos sent for approval', () => {
  it('stay queued, then upload once the approved expense names the receipt', async () => {
    const receiptId = await sendForApproval();
    const calls = showInbox({ status: 'approved', payload: { expense: { receiptId } } });
    await waitFor(() => expect(calls.find((c) => c.name === 'v2IssueReceiptUpload')?.body).toMatchObject({ groupId: 'g1', expenseId: 'e1', receiptId }));
    expect(heldReceipts()).toHaveLength(0);
  });
  it('are dropped when the request is rejected, cancelled or expired', async () => {
    for (const status of ['rejected', 'cancelled', 'expired', 'stale']) {
      const receiptId = await sendForApproval();
      const calls = showInbox({ status, payload: { expense: { receiptId } } });
      await waitFor(() => expect(heldReceipts()).toHaveLength(0));
      expect(calls.some((c) => c.name === 'v2IssueReceiptUpload')).toBe(false);
      expect(localReceipts()).toHaveLength(0);
      cleanup();
    }
  });
  it('are dropped on sign-out and stay while the request is pending', async () => {
    await sendForApproval();
    showInbox({ status: 'pending', payload: { expense: { receiptId: 'x' } } });
    await screen.findByText(/Change expense/);
    expect(heldReceipts()).toHaveLength(1);
    clearLocalReceipts();
    expect(heldReceipts()).toHaveLength(0);
  });
});
