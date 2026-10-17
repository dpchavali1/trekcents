// Expenses tab redesign: plural count, one toolbar row, rows that size to their content.
import { cleanup, render, screen, within } from '@testing-library/react';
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

const mount = (path: string) => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
const manyItems = Array.from({ length: 60 }, (_, i) => ({ ...lunch, expenseId: `x${i}`, description: `Item ${i} ${'long '.repeat(20)}` }));
beforeEach(() => { setLanguage('en'); clearStores(); window.location.hash = '#expenses'; feed = feedOf([person('a', 'u1'), person('b')], lunch); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Expenses tab', () => {
  it('uses the singular for one expense and the plural otherwise, in Hindi too', async () => {
    mockApi();
    mount('/groups/g1');
    expect(await screen.findByRole('heading', { name: '1 expense' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search by name or amount'), 'zzz');
    expect(await screen.findByRole('heading', { name: '0 expenses' })).toBeInTheDocument();
    cleanup(); sessionStorage.clear(); setLanguage('hi'); mockApi(); // a new session: the "zzz" search is not remembered
    mount('/groups/g1');
    expect(await screen.findByRole('heading', { name: '1 खर्च' })).toBeInTheDocument();
  });

  it('has one toolbar with search, Filters and Share and export that open panels below it', async () => {
    mockApi();
    mount('/groups/g1');
    const search = await screen.findByLabelText('Search by name or amount');
    const filters = screen.getByRole('button', { name: 'Filters' });
    const share = screen.getByRole('button', { name: 'Share and export' });
    const bar = search.closest('.toolbar')!;
    expect(bar.contains(filters) && bar.contains(share)).toBe(true);
    expect(filters).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(filters);
    expect(filters).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Category').closest('.tool-panel')).not.toHaveAttribute('hidden');
    expect(bar.contains(screen.getByLabelText('Category'))).toBe(false);
    await userEvent.click(share);
    expect(await screen.findByRole('button', { name: 'Download CSV' })).toBeVisible();
  });

  it('rows never carry a fixed height or absolute position, so content cannot clip', async () => {
    mockApi();
    mount('/groups/g1');
    const list = await screen.findByRole('region', { name: 'Expense list' });
    const row = within(list).getAllByRole('listitem')[0] as HTMLElement;
    expect(row.style.height).toBe('');
    expect(row.style.position).toBe('');
    expect(row.style.top).toBe('');
    expect((list as HTMLElement).style.height).toBe('');
    expect(within(row).getByRole('button', { name: 'Lunch' })).toBeInTheDocument();
  });

  it('pages long lists with Show more instead of an inner scroller', async () => {
    feed = feedOf([person('a', 'u1'), person('b')], ...manyItems);
    mockApi();
    mount('/groups/g1');
    const list = await screen.findByRole('region', { name: 'Expense list' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(25);
    expect(within(list).getByText('Showing 25 of 60')).toBeInTheDocument();
    await userEvent.click(within(list).getByRole('button', { name: 'Show more' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(50);
  });
});
