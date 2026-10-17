// Redesign batch B: group tabs and the expense detail view.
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
const open = async (tab = 'overview') => { window.location.hash = `#${tab}`; render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>); return screen.findByText('Goa'); };
beforeEach(() => { setLanguage('en'); clearStores(); feed = feedOf([person('a', 'u1'), person('b')], lunch); });

describe('group tabs', () => {
  it('defaults to Overview with the status region and header above the tabs', async () => {
    mockApi();
    await open();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((x) => x.textContent)).toEqual(['Overview', 'Expenses', 'People', 'Insights']);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'panel-overview');
    const list = screen.getByRole('tablist');
    expect(screen.getByRole('heading', { name: 'Goa', level: 1 }).compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit Lunch' })).toBeNull(); // Expenses is not the active tab
  });
  it('opens the tab named by the hash and writes the hash when a tab is chosen', async () => {
    mockApi();
    await open('people');
    expect(screen.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.click(screen.getByRole('tab', { name: 'Insights' }));
    expect(window.location.hash).toBe('#insights');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', 'panel-insights');
    expect(screen.getByRole('heading', { name: 'By category' })).toBeInTheDocument();
  });
  it('moves with the arrow keys, Home and End, with one tab stop', async () => {
    mockApi();
    await open();
    const [overview, expenses] = screen.getAllByRole('tab');
    expect(overview).toHaveAttribute('tabindex', '0');
    expect(expenses).toHaveAttribute('tabindex', '-1');
    overview.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(expenses).toHaveFocus();
    expect(expenses).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Insights' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}');
    expect(overview).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Insights' })).toHaveAttribute('aria-selected', 'true');
  });
  it('keeps filters when switching tabs', async () => {
    mockApi();
    await open('expenses');
    await userEvent.type(await screen.findByLabelText('Search by name or amount'), 'lun');
    await userEvent.click(screen.getByRole('tab', { name: 'People' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Expenses' }));
    expect(screen.getByLabelText('Search by name or amount')).toHaveValue('lun');
  });
  it('"Choose who you are" in the unlinked notice jumps to the People tab and focuses the picker', async () => {
    feed = feedOf([person('a'), person('b')], lunch);
    mockApi();
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Choose who you are' }));
    expect(screen.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(document.activeElement?.id).toBe('choose-who'));
  });
  it('the Get started buttons switch to People and focus the form', async () => {
    feed = feedOf([person('a', 'u1')]);
    mockApi();
    await open();
    await userEvent.click(await screen.findByRole('button', { name: /^Add person:/ }));
    expect(screen.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement?.tagName).toBe('INPUT');
    expect(document.getElementById('add-person')).toContainElement(document.activeElement as HTMLElement);
  });
  it('the People tab merges the list: role, you, linked, balance and a row menu; one rename path', async () => {
    mockApi('owner');
    await open('people');
    const rows = (await screen.findAllByRole('listitem')).filter((li) => li.classList.contains('person'));
    expect(within(rows[0]).getByText('owner')).toBeInTheDocument();
    expect(within(rows[0]).getByText('You')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not linked')).toBeInTheDocument();
    await userEvent.click(within(rows[1]).getByText('Actions'));
    expect(within(rows[1]).getByRole('button', { name: 'Rename B' })).toBeInTheDocument();
  });
});

describe('expense detail', () => {
  it('opens from the row title with the details for a viewer, and returns focus on close', async () => {
    mockApi('viewer');
    await open('expenses');
    const title = await screen.findByRole('button', { name: 'Lunch' });
    await userEvent.click(title);
    const dialog = await screen.findByRole('dialog', { name: 'Lunch' });
    expect(within(dialog).getByText('₹10.00')).toBeInTheDocument();
    expect(within(dialog).getByText('2026-02-01')).toBeInTheDocument();
    expect(within(dialog).getByText('A', { selector: 'dd' })).toBeInTheDocument();
    expect(within(dialog).getByText('No receipt photo')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Delete/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(title).toHaveFocus();
  });
  it('shows the split per person and offers Edit and Delete to a writer', async () => {
    mockApi('owner');
    await open('expenses');
    await userEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    const dialog = await screen.findByRole('dialog', { name: 'Lunch' });
    expect(within(dialog).getByText('Split')).toBeInTheDocument();
    expect(within(dialog).getAllByText('₹5.00')).toHaveLength(2);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete expense' }));
    const edit = await screen.findByRole('dialog');
    expect(within(edit).getByText('Delete this expense? You can restore it afterwards.')).toBeInTheDocument();
  });
  it('Edit opens the edit sheet', async () => {
    mockApi('editor');
    await open('expenses');
    await userEvent.click(await screen.findByRole('button', { name: 'Lunch' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Lunch' })).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('dialog', { name: /expense/i })).toBeInTheDocument();
  });
});
