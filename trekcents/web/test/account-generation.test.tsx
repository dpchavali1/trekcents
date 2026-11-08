// Review 11-07 findings 1 and 2: a request started for one account must not act for the account signed in after it.
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountSnapshot, getConfig, request, setAccount } from '../src/auth/api';
import { isEnabled, setRemoteOff } from '../../src/config/features';
import { refreshKillList } from '../../src/config/killSwitch';
import { SessionProvider, useSession } from '../src/auth/session';
import { clearLocalReceipts, holdForApproval, localReceipts, restoreLocalReceipts, setReceiptVault, uploadReceipt } from '../src/receipts/upload';
import type { VaultRecord } from '../src/receipts/vault';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const expiredReply = () => json(401, { error: { details: { code: 'AUTH_REQUIRED' } } });
const processed = { blob: new Blob(['A-private-photo']), byteSize: 15, sha256: 'a'.repeat(64) } as never;

afterEach(() => { clearLocalReceipts(); setAccount(null); vi.unstubAllGlobals(); });

describe('requests bound to the account that started them', () => {
  it('a save completing after a switch is rejected, and A\'s photo is never filed or uploaded under B', async () => {
    const rows = new Map<string, VaultRecord>();
    setReceiptVault({ put: async (r) => { rows.set(r.receiptId, r); }, remove: async (id) => { rows.delete(id); }, load: async () => [], clear: async () => { rows.clear(); } });
    let finish!: (r: Response) => void;
    const fetchMock = vi.fn((url: string) => url.includes('v2CreateExpense') ? new Promise<Response>((resolve) => { finish = resolve; }) : Promise.resolve(json(403, { error: { details: { code: 'ACCESS_DENIED' } } })));
    vi.stubGlobal('fetch', fetchMock);
    setAccount('account-A');
    await restoreLocalReceipts('account-A');
    const started = accountSnapshot();
    // What ExpenseDialog.run does: the upload runs only after the save, for the account that saved.
    const pending = request('POST', '/v1/call/v2CreateExpense', {}).then(() => uploadReceipt('group-A', 'expense-A', 'receipt-A', processed, started.uid!));
    clearLocalReceipts();
    setAccount('account-B');
    await restoreLocalReceipts('account-B');
    finish(json(200, { data: { revision: 1 } }));
    await expect(pending).rejects.toMatchObject({ code: 'STALE_ACCOUNT' });
    expect(rows.size).toBe(0);
    expect(localReceipts()).toEqual([]);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('v2IssueReceiptUpload'))).toBe(false);
  });

  it('uploads and holds named for another account than the restored one are refused', async () => {
    const rows = new Map<string, VaultRecord>();
    setReceiptVault({ put: async (r) => { rows.set(r.receiptId, r); }, remove: async (id) => { rows.delete(id); }, load: async () => [], clear: async () => { rows.clear(); } });
    setAccount('account-B');
    await restoreLocalReceipts('account-B');
    expect(await uploadReceipt('g', 'e', 'r1', processed, 'account-A')).toBe(false);
    holdForApproval({ groupId: 'g', expenseId: 'e', receiptId: 'r2', requestId: 'q', processed }, 'account-A');
    expect(rows.size).toBe(0);
    expect(localReceipts()).toEqual([]);
  });

  it('a stale 401 from account A does not expire the page signed in as B', async () => {
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const expired = vi.fn();
    addEventListener('trekcents:session-expired', expired);
    try {
      setAccount('account-A');
      const pending = request('GET', '/v1/me/groups').catch((e) => e);
      setAccount('account-B');
      finish(expiredReply());
      expect(await pending).toMatchObject({ code: 'STALE_ACCOUNT' });
      expect(expired).not.toHaveBeenCalled();
    } finally { removeEventListener('trekcents:session-expired', expired); }
  });

  it('a 401 for the current account still expires the page, also after a same-account session refresh', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => expiredReply()));
    const expired = vi.fn();
    addEventListener('trekcents:session-expired', expired);
    try {
      setAccount('account-A');
      const pending = request('GET', '/v1/me/groups').catch((e) => e);
      setAccount('account-A');
      expect(await pending).toMatchObject({ status: 401 });
      expect(expired).toHaveBeenCalledOnce();
    } finally { removeEventListener('trekcents:session-expired', expired); }
  });
});

describe('SessionProvider across an account switch', () => {
  function Probe() {
    const { state } = useSession();
    return <p>{state.status === 'in' ? `in:${state.session.uid}` : state.status}</p>;
  }

  it('ignores A\'s delayed 401 after switching to B, but signs out on B\'s own 401', async () => {
    setReceiptVault({ put: async () => {}, remove: async () => {}, load: async () => [], clear: async () => {} });
    let who = 'account-A';
    const held: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/v1/auth/session') return json(200, { data: { uid: who, email: null, csrfToken: 't' } });
      return new Promise<Response>((resolve) => { held.push(resolve); });
    }));
    render(<SessionProvider><Probe /></SessionProvider>);
    expect(await screen.findByText('in:account-A')).toBeInTheDocument();

    const stale = request('GET', '/v1/me/groups').catch(() => {});
    await waitFor(() => expect(held).toHaveLength(1));
    who = 'account-B';
    act(() => { dispatchEvent(new Event('trekcents:account-changed')); });
    expect(await screen.findByText('in:account-B')).toBeInTheDocument();
    await act(async () => { held[0](expiredReply()); await stale; });
    expect(screen.getByText('in:account-B')).toBeInTheDocument();

    const current = request('GET', '/v1/me/groups').catch(() => {});
    await waitFor(() => expect(held).toHaveLength(2));
    await act(async () => { held[1](expiredReply()); await current; });
    expect(await screen.findByText('out')).toBeInTheDocument();
  });

  it('the public config fetched across a setAccount still applies its kill list', async () => {
    let finish!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    const write = vi.fn(async () => {});
    // main.tsx starts the refresh while SessionProvider restores the session and calls setAccount.
    const refreshing = refreshKillList({ fetchConfig: getConfig, write });
    setAccount('account-A');
    finish(json(200, { data: { featuresOff: ['groupInsights'] } }));
    await refreshing;
    expect(write).toHaveBeenCalledWith(JSON.stringify(['groupInsights']));
    expect(isEnabled('groupInsights')).toBe(false);
    setRemoteOff([]);
  });
});
