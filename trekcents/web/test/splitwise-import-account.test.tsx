// Review 11-08 #2: a Splitwise import is bound to the account and screen it started on. These run the real panel and API
// wrapper with fetch intercepted, so they check what is actually sent.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setCsrf } from '../src/auth/api';
import { setLanguage } from '../src/i18n';
import { SplitwiseImportPanel } from '../src/routes/SplitwiseImportPanel';

const people = [{ participantId: 'a', displayName: 'Alice' }, { participantId: 'b', displayName: 'Bob' }] as never;
const csv = ['Date,Description,Category,Cost,Currency,Alice,Bob',
  '10/12/2026,Private dinner,Food,90.00,USD,60.00,-60.00',
  '10/13/2026,Private taxi,Transport,20.00,USD,10.00,-10.00'].join('\n');
const ok = () => new Response(JSON.stringify({ data: { revision: 1, doc: {} } }), { status: 200 });
const fail = (status: number, code: string) => new Response(JSON.stringify({ error: { details: { code } } }), { status });

let finish!: (r: Response) => void;
let fetcher: ReturnType<typeof vi.fn>;
// The first request waits until the test delivers its response; later ones succeed at once.
beforeEach(() => {
  setLanguage('en'); setAccount('account-A'); setCsrf('csrf-A');
  fetcher = vi.fn().mockImplementationOnce((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    finish = resolve;
    init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  })).mockImplementation(async () => ok());
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setAccount(null); setCsrf(null); });

async function start() {
  const onImported = vi.fn();
  const view = render(<SplitwiseImportPanel groupId="shared-group" currencyCode="USD" participants={people} onImported={onImported} />);
  await userEvent.upload(document.querySelector('input[type=file]')!, new File([csv], 'export.csv', { type: 'text/csv' }));
  await userEvent.click(await screen.findByText('Import expenses'));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  return { view, onImported };
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('Splitwise import stays with its account', () => {
  it('leaving the screen aborts the request in flight and sends nothing more, even after an account change', async () => {
    const { view } = await start();
    const first = fetcher.mock.calls[0][1] as RequestInit;
    view.unmount();
    expect(first.signal?.aborted).toBe(true);
    setAccount('account-B'); setCsrf('csrf-B');
    await act(async () => { finish(ok()); });
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops without sending the next row when the account changes, and reports nothing to the new account', async () => {
    const { onImported } = await start();
    setAccount('account-B');
    await act(async () => { finish(ok()); });
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.getByText('Import expenses')).not.toBeDisabled();
  });

  it('stops on ACCOUNT_CHANGED or an expired session and says how many rows were saved', async () => {
    for (const [status, code] of [[409, 'ACCOUNT_CHANGED'], [401, 'UNAUTHENTICATED']] as const) {
      fetcher.mockReset();
      fetcher.mockImplementationOnce(async () => ok()).mockImplementationOnce(async () => fail(status, code)).mockImplementation(async () => ok());
      const csv3 = `${csv}\n10/14/2026,Snacks,Food,10.00,USD,5.00,-5.00`;
      const onImported = vi.fn();
      render(<SplitwiseImportPanel groupId="g" currencyCode="USD" participants={people} onImported={onImported} />);
      await userEvent.upload(document.querySelector('input[type=file]')!, new File([csv3], 'export.csv', { type: 'text/csv' }));
      await userEvent.click(await screen.findByText('Import expenses'));
      expect(await screen.findByRole('status')).toHaveTextContent('Import stopped: 1 added before it stopped.');
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(onImported).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});
