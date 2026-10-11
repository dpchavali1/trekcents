import axe from 'axe-core';
import { cleanup, render, screen } from '@testing-library/react';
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
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  return screen.findByText('Goa');
};
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });


// jsdom has no layout, so colour contrast is covered by the shared CONTRAST_PAIRS jest test.
const violations = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`);

describe('accessibility on signed-in screens', () => {
  it('group page (editor) has no axe violations', async () => {
    mockApi('editor', () => ok({}));
    await open();
    await screen.findByText('Lunch');
    expect(await violations()).toEqual([]);
  });

  it('group page (viewer) has no axe violations', async () => {
    mockApi('viewer', () => ok({}));
    await open();
    await screen.findByText('Lunch');
    expect(await violations()).toEqual([]);
  });

  it('add-expense dialog: no violations, focus moves in, Escape closes and focus returns', async () => {
    mockApi('editor', () => ok({}));
    await open();
    const trigger = await screen.findByRole('button', { name: 'Add expense' });
    await userEvent.click(trigger);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(trigger.closest('[inert]')).not.toBeNull();
    expect(document.querySelector('header')?.closest('[inert]')).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(await violations()).toEqual([]);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('Tab stays inside the open dialog', async () => {
    mockApi('editor', () => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    const dialog = await screen.findByRole('dialog');
    for (let i = 0; i < 25; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    for (let i = 0; i < 25; i++) {
      await userEvent.tab({ shift: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  });

  it('a validation error is announced (role=alert) and the form has no violations', async () => {
    mockApi('editor', () => ok({}));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Add expense' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(await violations()).toEqual([]);
  });
});
