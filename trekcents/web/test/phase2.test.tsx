// Redesign phase 2 (Group page): status region, votes banner, balance hero, settle rows, collapsed filters, empty states.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import webResources from '../src/i18n/webResources.json';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', revision: 1 };
const repaid = { ...lunch, expenseId: 'r1', description: 'Repayment', payerParticipantId: 'b', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], convertedGroupAmountMinor: 500, originalAmountMinor: 500, categoryId: 'settlement', categorySource: 'USER', revision: 2 };
/** `me` is the participant this account is linked to ('a' paid for lunch, so is owed; 'b' owes). */
const feedOf = (me: 'a' | 'b' | null, ...items: unknown[]) => ({ items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', me === 'a' ? 'u1' : 'u9') }, { seq: 3, entityType: 'participant', doc: person('b', me === 'b' ? 'u1' : undefined) }, ...items.map((doc, i) => ({ seq: 4 + i, entityType: 'expense', doc }))], nextSeq: 3 + items.length, hasMore: false });

let feed = feedOf('a', lunch);
let requests: () => Response = () => json(403, { error: { details: {} } });
const vote = (id: string) => ({ requestId: id, kind: 'EXPENSE_CREATE', groupId: 'g1', requestedBy: 'u2', subjectId: 'x', status: 'pending', createdAt: 1, expiresAt: 9999999999999, payload: { summary: { description: 'Repayment', amountMinor: 500, expenseDate: '2026-02-01' } }, votes: [{ uid: 'u1', vote: null }, { uid: 'u2', vote: 'approve' }] });

function mockApi(role: string) {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && m[1] === 'v2ListRequests') return requests();
    if (m && ['v2ListInvites', 'v2ListMembers'].includes(m[1])) return json(403, { error: { details: {} } });
    if (m) { void init; return ok({ revision: 1 }); }
    return json(404, {});
  }));
}
const open = async (tab = 'expenses') => {
  window.location.hash = `#${tab}`;
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { setLanguage('en'); clearStores(); feed = feedOf('a', lunch); requests = () => json(403, { error: { details: {} } }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('status region', () => {
  it('shows results at the top of the page as a status and can be dismissed', async () => {
    mockApi('editor');
    await open('overview');
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as paid: B pays A ₹5.00' }));
    await userEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Recorded: B paid A ₹5.00.');
    expect(status).toHaveClass('notice', 'good');
    expect(status.closest('.status-region')).not.toBeNull();
    // Above the Expenses card, not inside it.
    await userEvent.click(screen.getByRole('tab', { name: 'Expenses' }));
    const card = screen.getByRole('region', { name: 'Expenses' });
    expect(status.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.contains(status)).toBe(false);
    await userEvent.click(within(status).getByRole('button', { name: 'Dismiss message' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('pending votes banner', () => {
  it('shows the count with a way to the Requests section, and hides at zero', async () => {
    requests = () => ok({ approvalRequired: true, requests: [vote('q1'), vote('q2')] });
    mockApi('editor');
    await open();
    const banner = await screen.findByText('2 requests waiting for your vote');
    expect(banner.closest('.notice')).toHaveClass('warn');
    await userEvent.click(screen.getByRole('button', { name: 'Review requests' }));
    expect(document.activeElement).toBe(document.getElementById('requests'));
    requests = () => ok({ approvalRequired: true, requests: [] });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(screen.queryByText(/waiting for your vote/)).toBeNull());
  });
  it('uses the singular for one request', async () => {
    requests = () => ok({ approvalRequired: true, requests: [vote('q1')] });
    mockApi('editor');
    await open();
    expect(await screen.findByText('1 request waiting for your vote')).toBeInTheDocument();
  });
});

describe('balance hero', () => {
  it('says "get back" with an up glyph when owed', async () => {
    mockApi('editor');
    await open();
    const hero = (await screen.findByText('You get back ₹5.00')).closest('.balance-hero')!;
    expect(hero).toHaveClass('owed');
    expect(hero.querySelector('svg.icon-arrow-up[aria-hidden="true"]')).not.toBeNull();
  });
  it('says "owe" with a down glyph when owing', async () => {
    feed = feedOf('b', lunch);
    mockApi('editor');
    await open();
    const hero = (await screen.findByText('You owe ₹5.00')).closest('.balance-hero')!;
    expect(hero).toHaveClass('owes');
    expect(hero.querySelector('svg.icon-arrow-down[aria-hidden="true"]')).not.toBeNull();
  });
  it('says settled up at zero', async () => {
    feed = feedOf('a', lunch, repaid);
    mockApi('editor');
    await open();
    const hero = (await screen.findByText('You are settled up')).closest('.balance-hero')!;
    expect(hero).toHaveClass('even');
    expect(screen.getByText('Everyone is settled up.')).toBeInTheDocument();
  });
  it('shows balances in the People list as word plus amount, with role, you and linked cues', async () => {
    mockApi('editor');
    await open('people');
    const rows = (await screen.findAllByRole('listitem')).filter((li) => li.classList.contains('person'));
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('is owed ₹5.00')).toBeInTheDocument();
    expect(within(rows[0]).getByText('You')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Linked')).toBeInTheDocument();
    expect(within(rows[1]).getByText('owes ₹5.00')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not linked')).toBeInTheDocument();
    expect(within(rows[1]).getByText(/Paid ₹0\.00 · Share ₹5\.00/)).toBeInTheDocument();
  });
});

describe('settle rows', () => {
  it('has one primary action per row, extras under More, the note, and an inline confirm', async () => {
    mockApi('editor');
    await open('overview');
    const row = (await screen.findByText('B pays A ₹5.00')).closest('li')!;
    expect(row).toHaveClass('settle-row', 'mine');
    expect(within(row).getByText('You')).toBeInTheDocument();
    expect(screen.getByText('MoniSplit does not move money. Pay outside the app, then record it here.')).toBeInTheDocument();
    const more = row.querySelector('details.more')!;
    expect(more.querySelector('summary')).toHaveTextContent('More');
    expect(within(more as HTMLElement).getByRole('button', { name: 'Send a reminder to B', hidden: true })).toBeInTheDocument();
    // Outside the disclosure there is exactly one button.
    const outside = within(row).getAllByRole('button').filter((b) => !more.contains(b));
    expect(outside.map((b) => b.textContent)).toEqual(['Mark as paid']);
    await userEvent.click(outside[0]);
    expect(within(row).getByRole('group', { name: 'Record this payment?' })).toBeInTheDocument();
  });
  it('gives a viewer only the reminder, with no More', async () => {
    mockApi('viewer');
    await open('overview');
    const row = (await screen.findByText('B pays A ₹5.00')).closest('li')!;
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['Remind']);
    expect(row.querySelector('details')).toBeNull();
  });
});

describe('filters disclosure', () => {
  it('counts active filters, hides them in a disclosure and clears them', async () => {
    mockApi('editor');
    await open();
    const search = await screen.findByLabelText('Search by name or amount');
    const toggle = screen.getByRole('button', { name: 'Filters' });
    const panel = screen.getByLabelText('Category').closest('.tool-panel')!;
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAttribute('hidden');
    expect(panel.contains(search)).toBe(false);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'food' } });
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: 'receipt' } });
    expect(await screen.findByText('Filters (2)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Show'), { target: { value: '' } });
    expect(screen.getByText('Filters (1)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Filters')).toBeInTheDocument();
    expect(screen.getByLabelText('Category')).toHaveValue('');
  });
});

describe('empty states', () => {
  it('invites a writer to add the first expense', async () => {
    feed = feedOf('a');
    mockApi('editor');
    await open();
    expect(await screen.findByText('No expenses yet. Add the first one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add the first expense' })).toBeInTheDocument();
  });
  it('tells a viewer who can add the first expense, with no button', async () => {
    feed = feedOf('a');
    mockApi('viewer');
    await open();
    expect(await screen.findByText('No expenses yet. The owner or an editor can add the first one.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add the first expense' })).toBeNull();
  });
  it('explains a filtered-out list and offers to clear the filters', async () => {
    mockApi('editor');
    await open();
    fireEvent.change(await screen.findByLabelText('Search by name or amount'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No expenses match these filters.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('1 expense')).toBeInTheDocument();
    expect(screen.queryByText('No expenses match these filters.')).toBeNull();
  });
});

describe('hi/te resources', () => {
  it('every web string has Hindi and Telugu text with the same placeholders', () => {
    const slots = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
    for (const [key, v] of Object.entries(webResources as Record<string, { hi?: string; te?: string }>)) {
      expect(v.hi, key).toBeTruthy();
      expect(v.te, key).toBeTruthy();
      expect(slots(v.hi!), key).toBe(slots(key));
      expect(slots(v.te!), key).toBe(slots(key));
    }
  });
});
