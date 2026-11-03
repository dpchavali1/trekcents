import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

// "By item" on the web (roadmap F4): item rows become one EXACT split; only the amounts are sent.
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => f === 'advancedSplits' || f === 'receiptItemization' }));

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };

type Call = { name: string; body: any };
function serve(exp: object = lunch) {
  const calls: Call[] = [];
  const feed = { items: [grp, person('a', 'u1'), person('b'), exp].map((doc, i) => ({ seq: i + 1, entityType: i === 0 ? 'group' : i < 3 ? 'participant' : 'expense', doc })), nextSeq: 4, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m?.[1] === 'v2UpdateExpense') { calls.push({ name: m[1], body: JSON.parse(init!.body as string) }); return ok({ revision: 4 }); }
    return new Response(JSON.stringify({ error: { details: {} } }), { status: 403 });
  }));
  window.location.hash = '#expenses';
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

const itemized = { ...lunch, splitMode: 'EXACT', splitShares: [{ participantId: 'a', value: 600 }, { participantId: 'b', value: 400 }] };
const remembered = JSON.stringify({ v: 1, items: [{ name: 'Pizza', amountText: '6', ids: ['a'] }, { name: 'Beer', amountText: '4', ids: ['b'] }],
  extras: { TAX: { amountText: '', equal: false }, SERVICE: { amountText: '', equal: false }, TIP: { amountText: '', equal: false }, DISCOUNT: { amountText: '', equal: false } }, printedTotalMinor: null });

it('reopens an itemized expense in By item from the rows remembered in this browser', async () => {
  localStorage.setItem('monisplit.items.v1.e1', remembered);
  serve(itemized);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  await vi.waitFor(() => expect((dialog.getAllByLabelText('Item')[0] as HTMLInputElement).value).toBe('Pizza'));
  expect((dialog.getAllByLabelText('Item')[1] as HTMLInputElement).value).toBe('Beer');
});

it('shows the saved split plainly when the remembered rows no longer match it', async () => {
  localStorage.setItem('monisplit.items.v1.e1', remembered);
  serve({ ...itemized, splitShares: [{ participantId: 'a', value: 700 }, { participantId: 'b', value: 300 }] });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  await vi.waitFor(() => expect(dialog.getByText(/no longer match how this expense is split/)).toBeTruthy());
  expect(dialog.queryByLabelText('Item')).toBeNull();
});

it('offers a custom tip, typed per person, that must add up', async () => {
  serve();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'ITEMS' } });
  fireEvent.change(dialog.getAllByLabelText('Price (INR)')[0], { target: { value: '100' } });
  fireEvent.click(dialog.getAllByLabelText('Everyone')[0]);
  fireEvent.change(dialog.getByLabelText('Tip (INR)'), { target: { value: '10' } });
  fireEvent.change(dialog.getByLabelText('How to share Tip'), { target: { value: 'CUSTOM' } });
  fireEvent.change(dialog.getByLabelText('Tip for A (INR)'), { target: { value: '3' } });
  fireEvent.change(dialog.getByLabelText('Tip for B (INR)'), { target: { value: '7' } });
  expect(dialog.getByText('Total ₹110.00')).toBeTruthy();
  fireEvent.change(dialog.getByLabelText('Tip for B (INR)'), { target: { value: '6' } });
  expect(dialog.getByText(/don't add up to the charge/)).toBeTruthy();
});

// PR-06a: printed numbers that disagree hold the split until the user continues anyway.
it('shows the subtotal and total mismatch and accepts them on Continue anyway', async () => {
  const { ItemizeFields } = await import('../src/routes/ItemizeFields');
  const { computeDraft, emptyItemDraft, newItemRow } = await import('../../src/features/expenses/itemizeForm');
  const people = [person('a'), person('b')] as never;
  const base = { ...emptyItemDraft(), items: [newItemRow({ name: 'Pizza', amountText: '20', ids: ['a'] })], printedSubtotalMinor: 3000, printedTotalMinor: 3000 };
  const onChange = vi.fn();
  render(<ItemizeFields draft={base} onChange={onChange} result={computeDraft(base, ['a', 'b'], 'USD')} people={people} code="USD" />);
  expect(screen.getByText(/don't add up to the receipt's subtotal/)).toBeTruthy();
  expect(screen.getByText(/Receipt totals don't match/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
  expect(onChange).toHaveBeenCalledWith({ ...base, acceptedMismatch: '1000|1000' });
});

it('itemizes a pre-start expense using the same founding members as balances', async () => {
  const calls = serve({ ...lunch, expenseDate: '2025-12-31' });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'ITEMS' } });
  fireEvent.change(dialog.getAllByLabelText('Price (INR)')[0], { target: { value: '100' } });
  fireEvent.click(dialog.getAllByLabelText('Everyone')[0]);
  expect(dialog.getByText('Total ₹100.00')).toBeTruthy();
  expect(dialog.queryByLabelText('Include people who had not joined by this date anyway')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].body.expense).toMatchObject({
    expenseDate: '2025-12-31', originalAmountMinor: 10000,
    splitShares: [{ participantId: 'a', value: 5000 }, { participantId: 'b', value: 5000 }],
  });
});

it('keeps a mistyped decimal comma visible and prevents saving a larger amount', async () => {
  const calls = serve();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  const amount = dialog.getByLabelText(/^Amount/);
  fireEvent.change(amount, { target: { value: '12,50' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  expect(dialog.getAllByText('Use digits, with a point for decimals, like 450 or 1,250.50.').length).toBeGreaterThan(0);
  expect((amount as HTMLInputElement).value).toBe('12,50');
  expect(calls).toHaveLength(0);
  fireEvent.change(amount, { target: { value: '12.50' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0].body.expense.originalAmountMinor).toBe(1250);
});

it('shows invalid split amounts immediately without also claiming the split is complete', async () => {
  serve();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Lunch' }));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText('Split between'), { target: { value: 'EXACT' } });
  fireEvent.change(dialog.getByLabelText('A (INR)'), { target: { value: '10' } });
  expect(dialog.getByText('All of it is split.')).toBeTruthy();
  fireEvent.change(dialog.getByLabelText('B (INR)'), { target: { value: '1,5' } });
  expect(dialog.queryByText('All of it is split.')).toBeNull();
  expect(dialog.getByText('Check the amount for B.')).toBeTruthy();
});
