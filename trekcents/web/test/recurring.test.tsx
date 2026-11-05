import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

// Recurring templates on the web: list, Add (editable occurrence form, deterministic id), Skip, Stop, Remove, create.
vi.mock('../../src/config/features', async (orig) => ({ ...(await orig<object>()), isEnabled: (f: string) => f === 'recurringExpenses' }));

const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };


const tmpl = (more: object = {}) => ({
  recurringId: 'rent', description: 'Rent', originalAmountMinor: 50000, originalCurrencyCode: 'INR', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', categoryId: 'other',
  frequency: 'MONTHLY', interval: 1, startDate: '2026-01-01', endDate: null, doneThrough: null, revision: 3, updatedAt: 1, updatedByUid: 'u1', createdByUid: 'u1', ...more,
});
type Call = { name: string; body: any };
function serve(templates: object[], expenses: object[] = [], reply?: (call: Call, n: number) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  const docs = [grp, person('a', 'u1'), person('b'), ...templates];
  const items = [...docs.map((doc, i) => ({ seq: i + 1, entityType: i === 0 ? 'group' : i < 3 ? 'participant' : 'recurring', doc })),
    ...expenses.map((doc, i) => ({ seq: docs.length + i + 1, entityType: 'expense', doc }))];
  const feed = { items, nextSeq: items.length + 1, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m) {
      if (!/Recurring|CreateExpense/.test(m[1])) return ok({ revision: 4 });
      const c = { name: m[1], body: JSON.parse(init!.body as string) };
      calls.push(c);
      return (await reply?.(c, calls.length)) ?? ok({ revision: 4 });
    }
    return new Response(JSON.stringify({ error: { details: {} } }), { status: 403 });
  }));
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return calls;
}
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('lists a template with its due dates; Add opens the editable occurrence form and saves under the occurrence id', async () => {
  const calls = serve([tmpl()]);
  const add = await screen.findAllByRole('button', { name: /^Add Rent for / });
  expect(add.length).toBeGreaterThan(1);
  fireEvent.click(add[0]);
  const dialog = within(screen.getByRole('dialog'));
  expect((dialog.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe('500.00');
  fireEvent.change(dialog.getByLabelText(/^Amount/), { target: { value: '650' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(calls.some((c) => c.name === 'v2CreateExpense')).toBe(true));
  const c = calls.find((x) => x.name === 'v2CreateExpense')!;
  expect(c.body.expense).toMatchObject({ expenseId: 'rent-20260101', expenseDate: '2026-01-01', originalAmountMinor: 65000 });
});

it('Skip moves doneThrough, Stop ends today, Remove archives, each with the revision lock', async () => {
  const calls = serve([tmpl()]);
  fireEvent.click((await screen.findAllByRole('button', { name: /^Skip Rent for 2026-01-01/ }))[0]);
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({ name: 'v2UpdateRecurring', body: { recurringId: 'rent', expectedRevision: 3, recurring: { doneThrough: '2026-01-01' } } });
  await screen.findByText(/Skipped “Rent”/);
  fireEvent.click(screen.getByRole('button', { name: 'Stop Rent' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Stop repeating' }));
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  await screen.findByText(/Stopped “Rent”/);
  expect(calls[1].body.recurring.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  fireEvent.click(screen.getByRole('button', { name: 'Remove Rent' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }));
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].body).toMatchObject({ archive: true, expectedRevision: 3 });
});

it('creates a last-day-of-month template whose first date snaps to a month end', async () => {
  const calls = serve([]);
  fireEvent.click(await screen.findByRole('button', { name: 'New recurring expense' }));
  const form = within(screen.getByRole('form', { name: 'New recurring expense' }));
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Rent' } });
  fireEvent.change(form.getByLabelText(/^Amount/), { target: { value: '1200' } });
  fireEvent.change(form.getByLabelText('Repeats'), { target: { value: 'MONTHLY_LAST_DAY' } });
  fireEvent.change(form.getByLabelText('First date'), { target: { value: '2026-02-10' } });
  fireEvent.click(form.getByRole('button', { name: 'Create recurring expense' }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({ name: 'v2CreateRecurring', body: { recurring: { frequency: 'MONTHLY_LAST_DAY', startDate: '2026-02-28', interval: 1, originalAmountMinor: 120000, splitMode: 'AUTO_ELIGIBLE' } } });
});

it('shows a rule it does not know without offering any dates (fail closed)', async () => {
  serve([tmpl({ frequency: 'FORTNIGHTLY' })]);
  expect(await screen.findByText(/Needs a newer version/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Add Rent/ })).toBeNull();
});

it('Repeat monthly opens the recurring form from an expense, a month later, and saves a template', async () => {
  window.location.hash = '#expenses';
  const calls = serve([], [{ ...lunch, description: 'Rent', expenseDate: '2026-02-10', revision: 1 }]);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Rent' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Repeat monthly' }));
  const form = within(await screen.findByRole('form', { name: 'New recurring expense' }));
  expect((form.getByLabelText(/^Description/) as HTMLInputElement).value).toBe('Rent');
  expect((form.getByLabelText(/^Amount/) as HTMLInputElement).value).toBe('10.00');
  expect((form.getByLabelText(/^(First|Start)/) as HTMLInputElement).value).toBe('2026-03-10');
  fireEvent.click(form.getByRole('button', { name: 'Create recurring expense' }));
  await vi.waitFor(() => expect(calls.some((c) => c.name === 'v2CreateRecurring')).toBe(true));
  expect(calls.find((c) => c.name === 'v2CreateRecurring')!.body.recurring).toMatchObject({ description: 'Rent', originalAmountMinor: 1000, startDate: '2026-03-10', frequency: 'MONTHLY' });
});

it('a retry keeps the operation id only for the same content, and a create that already landed is saved as an update', async () => {
  // Attempts 1 and 2 land on the server but their answers are lost; attempt 3 changed the amount, so its new id finds the template.
  let landed: object | null = null;
  const calls = serve([], [], (c, n) => {
    if (n <= 2) { landed = { ...c.body.recurring, revision: 1 }; return Promise.reject(new TypeError('Failed to fetch')); }
    if (c.name === 'v2CreateRecurring') return new Response(JSON.stringify({ error: { details: { code: 'CONFLICT', server: { revision: 1, doc: landed } } } }), { status: 409 });
  });
  fireEvent.click(await screen.findByRole('button', { name: 'New recurring expense' }));
  const form = within(screen.getByRole('form', { name: 'New recurring expense' }));
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Rent' } });
  fireEvent.change(form.getByLabelText(/^Amount/), { target: { value: '1200' } });
  const save = () => fireEvent.click(form.getByRole('button', { name: 'Create recurring expense' }));
  save(); await vi.waitFor(() => expect(calls).toHaveLength(1));
  await form.findByRole('alert');
  save(); await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1].body.operationId).toBe(calls[0].body.operationId); // same content: the server can replay it
  await vi.waitFor(() => expect((form.getByRole('button', { name: 'Create recurring expense' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(form.getByLabelText(/^Amount/), { target: { value: '1300' } });
  save(); await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2].name).toBe('v2CreateRecurring');
  expect(calls[2].body.operationId).not.toBe(calls[0].body.operationId); // changed content: never OPERATION_REUSED
  expect(await form.findByText('Something changed while sending. Press Save again.')).toBeTruthy();
  await vi.waitFor(() => expect((form.getByRole('button', { name: 'Create recurring expense' }) as HTMLButtonElement).disabled).toBe(false));
  save(); await vi.waitFor(() => expect(calls).toHaveLength(4));
  expect(calls[3]).toMatchObject({ name: 'v2UpdateRecurring', body: { recurringId: calls[0].body.recurring.recurringId, expectedRevision: 1, recurring: { originalAmountMinor: 130000 } } });
  expect(calls[3].body.operationId).not.toBe(calls[2].body.operationId);
  await screen.findByText(/Saved “Rent”/);
});

it('Edit on a second template while the form is open edits that template, not the first', async () => {
  // Same revision on both, so a stale recurringId would not be caught by the revision lock.
  const calls = serve([tmpl(), tmpl({ recurringId: 'wifi', description: 'Wifi', originalAmountMinor: 9900 })]);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Rent' }));
  expect((within(screen.getByRole('form', { name: 'Edit recurring expense' })).getByLabelText('Description') as HTMLInputElement).value).toBe('Rent');
  fireEvent.click(screen.getByRole('button', { name: 'Edit Wifi' }));
  const form = within(screen.getByRole('form', { name: 'Edit recurring expense' }));
  expect((form.getByLabelText('Description') as HTMLInputElement).value).toBe('Wifi');
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Fibre' } });
  fireEvent.click(form.getByRole('button', { name: 'Save recurring expense' }));
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  expect(calls[0]).toMatchObject({ name: 'v2UpdateRecurring', body: { recurringId: 'wifi', expectedRevision: 3, recurring: { recurringId: 'wifi', description: 'Fibre' } } });
});

it('an edit whose answer was lost is detected on the next save, which then updates at the server revision', async () => {
  // Attempt 1 lands (revision 4) but its answer is lost; attempt 2 changed the amount and still carries revision 3.
  let landed: object | null = null;
  const conflict = (doc: object | null) => new Response(JSON.stringify({ error: { details: { code: 'CONFLICT', server: { revision: 4, doc } } } }), { status: 409 });
  const calls = serve([tmpl()], [], (c, n) => {
    if (n === 1) { landed = { ...tmpl(), ...c.body.recurring, revision: 4 }; return Promise.reject(new TypeError('Failed to fetch')); }
    if (c.body.expectedRevision === 3) return conflict(landed);
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Rent' }));
  const form = within(screen.getByRole('form', { name: 'Edit recurring expense' }));
  const save = () => fireEvent.click(form.getByRole('button', { name: 'Save recurring expense' }));
  const idle = () => vi.waitFor(() => expect((form.getByRole('button', { name: 'Save recurring expense' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Rent 2' } });
  save(); await vi.waitFor(() => expect(calls).toHaveLength(1)); await idle();
  fireEvent.change(form.getByLabelText(/^Amount/), { target: { value: '600' } });
  save(); await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(await form.findByText('Something changed while sending. Press Save again.')).toBeTruthy();
  await idle();
  save(); await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2]).toMatchObject({ name: 'v2UpdateRecurring', body: { expectedRevision: 4, recurring: { description: 'Rent 2', originalAmountMinor: 60000 } } });
  await screen.findByText(/Saved “Rent 2”/);
});

it('a conflict with someone else\'s edit is still reported as a conflict, not taken over', async () => {
  const calls = serve([tmpl()], [], () => new Response(JSON.stringify({ error: { details: { code: 'CONFLICT', server: { revision: 4, doc: tmpl({ description: 'Theirs', revision: 4 }) } } } }), { status: 409 }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Rent' }));
  const form = within(screen.getByRole('form', { name: 'Edit recurring expense' }));
  fireEvent.change(form.getByLabelText('Description'), { target: { value: 'Mine' } });
  for (const n of [1, 2]) {
    fireEvent.click(form.getByRole('button', { name: 'Save recurring expense' }));
    await vi.waitFor(() => expect(calls).toHaveLength(n));
    await vi.waitFor(() => expect((form.getByRole('button', { name: 'Save recurring expense' }) as HTMLButtonElement).disabled).toBe(false));
  }
  expect(calls[1].body.expectedRevision).toBe(3);
});
