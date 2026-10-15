import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

// Settlement requests on the web: see, dismiss, act (opens the repayment confirmation, records nothing), send.
let on = true;
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => on && f === 'settlementRequests' }));

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
// a paid 1000 for a and b equally: b owes a 500.
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const view = (more: object = {}) => ({ requestId: 'r1', groupId: 'g1', fromParticipantId: 'a', toParticipantId: 'b', amountMinor: 500, currencyCode: 'INR', status: 'OPEN', createdAt: 1, ...more });
type Call = { name: string; body: any };
function serve(list: { incoming: object[]; sent: object[] }, me = 'a') {
  const calls: Call[] = [];
  const docs = [grp, person('a', me === 'a' ? 'u1' : undefined), person('b', me === 'b' ? 'u1' : undefined), lunch];
  const feed = { items: docs.map((doc, i) => ({ seq: i + 1, entityType: i === 0 ? 'group' : i < 3 ? 'participant' : 'expense', doc })), nextSeq: docs.length + 1, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m) { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return ok(m[1] === 'v2ListSettlementRequests' ? list : { revision: 1, doc: view() }); }
    return new Response(JSON.stringify({ error: { details: {} } }), { status: 403 });
  }));
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return calls;
}
beforeEach(() => { on = true; setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows an incoming request; Record payment opens the repayment confirmation prefilled and records nothing by itself', async () => {
  // u1 is person a, who owes b 500? lunch was paid by a, so b owes a; make the request come from b to a.
  const calls = serve({ incoming: [view({ fromParticipantId: 'a', toParticipantId: 'b' })], sent: [] });
  const group = await screen.findByRole('group', { name: /B asked for/ });
  // The card can render before the group and role have loaded; the button appears only once the person can write.
  fireEvent.click(await within(group).findByRole('button', { name: 'Record payment' }));
  const confirm = await screen.findByRole('group', { name: 'Record this payment?' });
  expect(confirm.textContent).toMatch(/A paid B/);
  expect(calls.some((c) => c.name === 'v2CreateExpense')).toBe(false);
});

it('dismisses a request through the server and removes it', async () => {
  const calls = serve({ incoming: [view({ fromParticipantId: 'a', toParticipantId: 'b' })], sent: [] });
  const group = await screen.findByRole('group', { name: /B asked for/ });
  fireEvent.click(within(group).getByRole('button', { name: 'Dismiss' }));
  await vi.waitFor(() => expect(calls.find((c) => c.name === 'v2DismissSettlementRequest')?.body).toMatchObject({ groupId: 'g1', requestId: 'r1' }));
  await vi.waitFor(() => expect(screen.queryByRole('group', { name: /B asked for/ })).toBeNull());
});

it('shows a sent request and lets the sender withdraw it', async () => {
  const calls = serve({ incoming: [], sent: [view({ fromParticipantId: 'b', toParticipantId: 'a' })] });
  const group = await screen.findByRole('group', { name: /You asked B for/ });
  fireEvent.click(within(group).getByRole('button', { name: 'Withdraw' }));
  await vi.waitFor(() => expect(calls.some((c) => c.name === 'v2DismissSettlementRequest')).toBe(true));
});

it('offers Request payment on money owed to me and sends one operation per retry', async () => {
  const calls = serve({ incoming: [], sent: [] });
  const btn = await screen.findByRole('button', { name: 'Request payment from B' });
  fireEvent.click(btn);
  await vi.waitFor(() => expect(calls.filter((c) => c.name === 'v2CreateSettlementRequest')).toHaveLength(1));
  expect(calls.find((c) => c.name === 'v2CreateSettlementRequest')!.body).toMatchObject({ groupId: 'g1', fromParticipantId: 'b', toParticipantId: 'a', amountMinor: 500, currencyCode: 'INR' });
  await screen.findByText(/Request sent to B/);
});

it('is entirely absent when the flag is off', async () => {
  on = false;
  const calls = serve({ incoming: [view()], sent: [] });
  await screen.findByRole('button', { name: /Mark as paid/ });
  expect(screen.queryByText('Payment requests')).toBeNull();
  expect(screen.queryByRole('button', { name: /Request payment/ })).toBeNull();
  expect(calls.some((c) => /SettlementRequest/.test(c.name))).toBe(false);
});
