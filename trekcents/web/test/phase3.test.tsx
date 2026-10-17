// Redesign phase 2b (Group page): filter chips, page order, get-started checklist, expense row, sync line.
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
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', revision: 1 };
const feedOf = (parts: unknown[], ...items: unknown[]) => ({ items: [{ seq: 1, entityType: 'group', doc: grp }, ...parts.map((doc, i) => ({ seq: 2 + i, entityType: 'participant', doc })), ...items.map((doc, i) => ({ seq: 10 + i, entityType: 'expense', doc }))], nextSeq: 20, hasMore: false });
let feed = feedOf([person('a', 'u1'), person('b')], lunch);

function mockApi(role = 'owner') {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    if (/\/v1\/call\/v2ListInvites/.test(url)) return ok([]);
    if (/\/v1\/call\/v2(ListMembers|ListRequests)/.test(url)) return json(403, { error: { details: {} } });
    return ok({ revision: 1 });
  }));
}
const open = async (tab = 'expenses') => { window.location.hash = `#${tab}`; render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>); return screen.findByText('Goa'); };
beforeEach(() => { setLanguage('en'); clearStores(); feed = feedOf([person('a', 'u1'), person('b')], lunch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('filter chips', () => {
  it('shows a removable chip per active filter and clears them all', async () => {
    mockApi();
    await open();
    await userEvent.type(await screen.findByLabelText('Search by name or amount'), 'lun');
    const chips = await screen.findByRole('list', { name: 'Active filters' });
    expect(within(chips).getByText(/Search: lun/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.queryByRole('list', { name: 'Active filters' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Search by name or amount'), 'x');
    await userEvent.click(within(await screen.findByRole('list', { name: 'Active filters' })).getByRole('button', { name: 'Remove filter: Search: x' }));
    expect(screen.queryByRole('list', { name: 'Active filters' })).toBeNull();
  });
});

describe('page order', () => {
  it('lists the tabs in order, with Expenses above People and small section headings', async () => {
    mockApi();
    await open(); await screen.findByText('Lunch');
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Overview', 'Expenses', 'People', 'Insights']);
    const expenses = screen.getByRole('region', { name: 'Expenses' });
    await userEvent.click(screen.getByRole('tab', { name: 'People' }));
    const people = screen.getByRole('heading', { name: 'People', level: 2 });
    expect(expenses.compareDocumentPosition(people) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(people).toHaveClass('section');
    await userEvent.click(screen.getByRole('tab', { name: 'Insights' }));
    expect(screen.getByRole('heading', { name: 'By category' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Highlights' })).toBeInTheDocument();
  });
});

describe('get started checklist', () => {
  it('offers an action per open step and ticks the finished ones', async () => {
    feed = feedOf([person('a', 'u1')]);
    mockApi();
    await open('overview');
    await screen.findByText('Get started');
    expect(screen.getByRole('button', { name: /^Add person:/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Create invite link:/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Add first expense:/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('ticks a step with a Done word once it is complete', async () => {
    feed = feedOf([person('a', 'u1'), person('b')]);
    mockApi();
    await open('overview'); await screen.findByText('Get started');
    expect(screen.queryByRole('button', { name: /^Add person:/ })).toBeNull();
    expect(screen.getByText('Done:')).toBeInTheDocument();
  });
});

describe('expense row and sync line', () => {
  it('keeps Edit as a labelled icon button and shows the amount', async () => {
    mockApi();
    await open();
    const edit = await screen.findByRole('button', { name: 'Edit Lunch' });
    expect(edit).toHaveClass('icon-btn');
    expect(edit.closest('li')).toHaveTextContent('₹10.00');
  });
  it('shows when the group was last updated, not a Refreshing notice', async () => {
    mockApi();
    await open();
    expect(await screen.findByText(/^Updated /)).toBeInTheDocument();
    expect(screen.queryByText('Refreshing…')).toBeNull();
  });
});
