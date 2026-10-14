import { cleanup, render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

// An expense saved by a newer app with a split this build does not know (0.5 #2): never read as an equal split.
const ok = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };

const serve = (hotel: object) => {
  const feed = { items: [grp, person('a', 'u1'), person('b'), lunch, hotel].map((doc, i) => ({ seq: i + 1, entityType: i === 0 ? 'group' : i < 3 ? 'participant' : 'expense', doc })), nextSeq: 5, hasMore: false };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    return new Response(JSON.stringify({ error: { details: {} } }), { status: 403 });
  }));
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
};

beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('asks for a reload instead of showing balances, and offers no Edit for the newer expense', async () => {
  serve({ ...lunch, expenseId: 'e2', description: 'Hotel', splitMode: 'FUTURE_MODE' });
  expect(await screen.findByText('This group has an expense from a newer version of MoniSplit. Reload the page to see its balances.')).toBeTruthy();
  expect(screen.queryByText('Settle up')).toBeNull();
  expect(await screen.findByRole('button', { name: 'Edit Lunch' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit Hotel' })).toBeNull();
  expect(screen.getByText('Saved by a newer MoniSplit')).toBeTruthy();
});

it('reads an exact split into balances, but does not offer the equal-only Edit for it', async () => {
  serve({ ...lunch, expenseId: 'e2', description: 'Hotel', splitMode: 'EXACT', splitShares: [{ participantId: 'a', value: 1000 }] });
  expect(await screen.findByRole('button', { name: 'Edit Lunch' })).toBeTruthy();
  expect(screen.queryByText(/Reload the page to see its balances/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit Hotel' })).toBeNull();
  expect(screen.getByText('Saved by a newer MoniSplit')).toBeTruthy();
});
