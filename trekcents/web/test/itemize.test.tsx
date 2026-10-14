import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

// "By item" on the web (roadmap F4): item rows become one EXACT split; only the amounts are sent.
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => f === 'advancedSplits' }));

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };

type Call = { name: string; body: any };
function serve() {
  const calls: Call[] = [];
  const feed = { items: [grp, person('a', 'u1'), person('b'), lunch].map((doc, i) => ({ seq: i + 1, entityType: i === 0 ? 'group' : i < 3 ? 'participant' : 'expense', doc })), nextSeq: 4, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m?.[1] === 'v2UpdateExpense') { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return ok({ revision: 4 }); }
    return new Response(JSON.stringify({ error: { details: {} } }), { status: 403 });
  }));
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return calls;
}

beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('splits by item: tax follows what each had, and the total becomes the amount', async () => {
  const calls = serve();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'ITEMS' } });
  fireEvent.change(dialog.getAllByLabelText('Item')[0], { target: { value: 'Pizza' } });
  fireEvent.change(dialog.getAllByLabelText('Price (INR)')[0], { target: { value: '300' } });
  expect(dialog.getByText('Pick who had Pizza.')).toBeTruthy();
  fireEvent.click(dialog.getAllByLabelText('Everyone')[0]);
  fireEvent.click(dialog.getByRole('button', { name: 'Add item' }));
  fireEvent.change(dialog.getAllByLabelText('Item')[1], { target: { value: 'Beer' } });
  fireEvent.change(dialog.getAllByLabelText('Price (INR)')[1], { target: { value: '100' } });
  fireEvent.click(dialog.getByLabelText('B'));
  fireEvent.change(dialog.getByLabelText('Tax (INR)'), { target: { value: '40' } });
  expect(dialog.getByText('Total ₹440.00')).toBeTruthy();
  expect((dialog.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe('440.00');
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].body.expense).toMatchObject({
    originalAmountMinor: 44000, splitMode: 'EXACT',
    splitShares: [{ participantId: 'a', value: 16500 }, { participantId: 'b', value: 27500 }],
  });
  expect(JSON.stringify(calls[0].body)).not.toMatch(/Pizza|Beer/);
});

it('does not save while an item has nobody picked', async () => {
  const calls = serve();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'ITEMS' } });
  fireEvent.change(dialog.getAllByLabelText('Price (INR)')[0], { target: { value: '300' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert').textContent).toContain('Pick who had this item.');
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'EVERYONE' } });
  expect(dialog.queryByLabelText('Price (INR)')).toBeNull();
  expect(calls).toHaveLength(0);
});
