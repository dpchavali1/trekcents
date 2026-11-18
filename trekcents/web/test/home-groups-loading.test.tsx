// Home must never show the empty "create your first group" state before the group list has loaded (user feedback 11-17:
// it read as "my groups and balances are gone"). Loading says so, a failure says why, and a return to Home in the same tab
// shows the last list while it refreshes, for that account only.
import { cleanup, render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { clearStores } from '../src/groups/store';
import { clearGroupList, dropFromGroupList, groupListEpoch, holdGroupList, recallGroupList } from '../src/groups/groupListMemory';
import type { GroupSummary } from '../src/groups/api';
import { setLanguage } from '../src/i18n';
import { createTestRouter } from '../src/routes/router';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const app = () => render(<SessionProvider><RouterProvider router={createTestRouter('/')} /></SessionProvider>);
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }], cursor: '1', hasMore: false, snapshotAt: 1 };
const never = new Promise<Response>(() => {});

function serve(groups: () => Promise<Response>, uid = 'u1') {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid, email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/me/groups') return groups();
    if (url.includes('/changes')) return ok(feed);
    if (url.includes('v2GetProfile')) return ok({ displayName: null });
    return json(404, {});
  }));
}
const oneGroup = async () => ok([{ groupId: 'g1', role: 'owner', revoked: false, members: 2 }]);

beforeEach(() => { setLanguage('en'); localStorage.clear(); clearStores(); clearGroupList(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Home group list loading', () => {
  it('says it is loading, and never shows the empty "create your first group" state, until the list arrives', async () => {
    serve(() => never);
    app();
    expect(await screen.findByText('Loading your groups…')).toBeInTheDocument();
    expect(screen.queryByText('Your first group starts here')).toBeNull();
    expect(screen.queryByText('Start here')).toBeNull();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('shows the empty state only once the list has loaded and is really empty', async () => {
    serve(async () => ok([]));
    app();
    expect(await screen.findByText('Your first group starts here')).toBeInTheDocument();
    expect(screen.getByText('Start here')).toBeInTheDocument();
    expect(screen.queryByText('Loading your groups…')).toBeNull();
  });

  it('a failed first load says why and offers Try again, not the empty state', async () => {
    serve(async () => json(500, { error: { code: 'INTERNAL' } }));
    app();
    expect(await screen.findByText('Could not load your groups. Check your connection and try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Your first group starts here')).toBeNull();
    expect(screen.queryByText('Loading your groups…')).toBeNull();
  });

  it('coming back to Home in the same tab shows the last list while it refreshes', async () => {
    serve(oneGroup);
    app();
    expect(await screen.findByText('Goa')).toBeInTheDocument();
    cleanup();
    serve(() => never);
    app();
    expect(await screen.findByText('Goa')).toBeInTheDocument();
    expect(screen.getByText(/Group list updated/)).toBeInTheDocument();
    expect(screen.queryByText('Loading your groups…')).toBeNull();
    expect(screen.queryByText('Your first group starts here')).toBeNull();
  });

  it('another account never sees the last list', async () => {
    serve(oneGroup);
    app();
    expect(await screen.findByText('Goa')).toBeInTheDocument();
    cleanup();
    serve(() => never, 'u2');
    app();
    expect(await screen.findByText('Loading your groups…')).toBeInTheDocument();
    expect(screen.queryByText('Goa')).toBeNull();
  });
});

describe('group list memory', () => {
  const list = [{ groupId: 'g1', role: 'owner', revoked: false, members: 2, group: grp }] as unknown as GroupSummary[];
  it('is per account', () => {
    holdGroupList('u1', list, 1, groupListEpoch());
    expect(recallGroupList('u1')?.groups).toHaveLength(1);
    expect(recallGroupList('u2')).toBeNull();
  });
  it('is dropped on clear (sign-out, expiry, account change, deletion), and a read started before cannot put it back', () => {
    const since = groupListEpoch();
    holdGroupList('u1', list, 1, since);
    clearGroupList();
    expect(recallGroupList('u1')).toBeNull();
    holdGroupList('u1', list, 2, since);
    expect(recallGroupList('u1')).toBeNull();
  });
  it('forgets a group the user left or deleted', () => {
    holdGroupList('u1', list, 1, groupListEpoch());
    dropFromGroupList('g1');
    expect(recallGroupList('u1')?.groups).toEqual([]);
  });
});
