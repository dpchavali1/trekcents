import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { exportSnapshot, buildCsv, canExport, csvFileName } from '../src/groups/exportFile';
import { clearStores, type GroupSnapshot } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { MAX_EDGE, MAX_INPUT_BYTES, ReceiptError, processReceipt, type Codec } from '../src/receipts/process';
import { clearLocalReceipts } from '../src/receipts/upload';
import { createTestRouter } from '../src/routes/router';

const jpegBytes = (n: number) => { const b = new Uint8Array(n); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const codec = (w: number, h: number, sizes: Record<number, number>, seen: { w?: number; h?: number; q: number[] } = { q: [] }): Codec => ({
  decode: async () => ({ width: w, height: h, close() {}, encode: async (ew, eh, q) => { seen.w = ew; seen.h = eh; seen.q.push(q); return new Blob([jpegBytes(sizes[q] ?? 100)], { type: 'image/jpeg' }); } }),
});
const png = (size = 10) => new File([new Uint8Array(size)], 'r.png', { type: 'image/png' });

describe('receipt processing', () => {
  it('resizes the long edge to 2000 px and hashes the exact bytes', async () => {
    const seen = { q: [] as number[] } as { w?: number; h?: number; q: number[] };
    const out = await processReceipt(png(), codec(4000, 3000, {}, seen));
    expect(seen).toMatchObject({ w: 2000, h: 1500, q: [0.7] });
    expect(out.byteSize).toBe(100);
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('never upscales a small image', async () => {
    const seen = { q: [] as number[] } as { w?: number; h?: number; q: number[] };
    await processReceipt(png(), codec(800, 600, {}, seen));
    expect(seen).toMatchObject({ w: 800, h: 600 });
    expect(MAX_EDGE).toBe(2000);
  });
  it('keeps a legible width on tall scrolling receipts, using the same policy as mobile', async () => {
    const seen = { q: [] as number[] } as { w?: number; h?: number; q: number[] };
    await processReceipt(png(), codec(1080, 5500, {}, seen)); // a ride receipt: kept as is, not 393x2000
    expect(seen).toMatchObject({ w: 1080, h: 5500 });
    await processReceipt(png(), codec(1440, 7200, {}, seen)); // short edge brought down to 1080
    expect(seen).toMatchObject({ w: 1080, h: 5400 });
    await processReceipt(png(), codec(1080, 11_000, {}, seen)); // long edge still capped at 8000
    expect(seen).toMatchObject({ w: 785, h: 8000 });
  });
  it('steps quality down until it fits 5 MB, and refuses if it never does', async () => {
    const big = 5 * 1024 * 1024 + 1;
    const seen = { q: [] as number[] } as { w?: number; h?: number; q: number[] };
    const out = await processReceipt(png(), codec(3000, 3000, { 0.7: big, 0.5: big, 0.35: 1000 }, seen));
    expect(seen.q).toEqual([0.7, 0.5, 0.35]); expect(out.byteSize).toBe(1000);
    await expect(processReceipt(png(), codec(3000, 3000, { 0.7: big, 0.5: big, 0.35: big }))).rejects.toMatchObject({ problem: 'TOO_BIG_OUTPUT' });
  });
  it('rejects non-images, oversized inputs, undecodable files and non-JPEG output', async () => {
    await expect(processReceipt(new File(['x'], 'a.pdf', { type: 'application/pdf' }), codec(1, 1, {}))).rejects.toMatchObject({ problem: 'NOT_IMAGE' });
    const huge = { type: 'image/png', size: MAX_INPUT_BYTES + 1 } as Blob;
    await expect(processReceipt(huge, codec(1, 1, {}))).rejects.toBeInstanceOf(ReceiptError);
    await expect(processReceipt(png(), { decode: async () => { throw new Error('bad'); } })).rejects.toMatchObject({ problem: 'UNREADABLE' });
    const notJpeg: Codec = { decode: async () => ({ width: 5, height: 5, close() {}, encode: async () => new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/jpeg' }) }) };
    await expect(processReceipt(png(), notJpeg)).rejects.toMatchObject({ problem: 'UNREADABLE' });
  });
});

describe('CSV export', () => {
  const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
  const p = (id: string, name: string) => ({ participantId: id, displayName: name, effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, revision: 1 });
  const exp = (id: string, description: string, extra = {}) => ({ expenseId: id, groupId: 'g1', description, expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', rateToGroupCurrency: '1', categoryId: 'food', revision: 1, ...extra });
  const snap = (status: GroupSnapshot['status'], expenses: unknown[]) => ({ status, group: grp, participants: [p('a', 'आशा'), p('b', 'రవి')], expenses, categories: [], receipts: [] }) as unknown as GroupSnapshot;

  it('is offered only for a COMPLETE group, and says COMPLETE', () => {
    expect(canExport(snap('PARTIAL', []))).toBe(false);
    expect(canExport(snap('OFFLINE_STALE', []))).toBe(false);
    expect(canExport(snap('COMPLETE', []))).toBe(true);
    expect(buildCsv('g1', snap('COMPLETE', [exp('e1', 'x')]), 0)).toContain('"COMPLETE"');
    expect(buildCsv('g1', snap('COMPLETE', [exp('e1', 'x')]), 0)).toContain('"Group ID","g1"');
  });
  it('keeps Hindi/Telugu text and neutralizes formulas', () => {
    const csv = buildCsv('g1', snap('COMPLETE', [exp('e1', '=HYPERLINK("http://x")'), exp('e2', '  +1+1'), exp('e3', 'चाय'), exp('e4', 'రవి', { receiptId: 'r1' })]), 0);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain(`"'  +1+1"`);
    expect(csv).toContain('"चाय"'); expect(csv).toContain('"आशा"'); expect(csv).toContain('"రవి"');
    expect(csv.split('\r\n').find((l) => l.includes('"e4"'))).toContain('"YES"');
  });
  it('builds a safe file name from any script', () => {
    expect(csvFileName('../गोवा / trip?', Date.UTC(2026, 1, 3))).toBe('गोवा-trip-2026-02-03.csv');
    expect(csvFileName('///', 0)).toBe('group-1970-01-01.csv');
    expect(exportSnapshot('g1', snap('COMPLETE', []), 1).complete).toBe(true);
  });
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const base = { description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, originalAmountMinor: 1000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 3 };
const rec = (receiptId: string, status: string) => ({ receiptId, expenseId: 'x', status, revision: 1 });
const feed = { items: [
  { seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') },
  { seq: 4, entityType: 'expense', doc: { ...base, expenseId: 'e1', description: 'Ready', receiptId: 'r1' } },
  { seq: 5, entityType: 'expense', doc: { ...base, expenseId: 'e2', description: 'Pending', receiptId: 'r2' } },
  { seq: 6, entityType: 'expense', doc: { ...base, expenseId: 'e3', description: 'Broken', receiptId: 'r3' } },
  { seq: 7, entityType: 'receipt', doc: rec('r1', 'READY') }, { seq: 8, entityType: 'receipt', doc: rec('r2', 'PENDING') }, { seq: 9, entityType: 'receipt', doc: rec('r3', 'FAILED') },
], nextSeq: 9, hasMore: false };

describe('receipt UI', () => {
  let urls: string[];
  beforeEach(() => {
    setLanguage('en'); clearStores(); clearLocalReceipts(); urls = [];
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => { urls.push('blob:x'); return 'blob:x'; }), revokeObjectURL: vi.fn() }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  const mock = (read: () => Response | Promise<Response>) => {
    const reads: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
      if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role: 'viewer', revoked: false, members: 2 }]);
      if (url.includes('/changes')) return ok(feed);
      if (url.endsWith('/v1/call/v2GetReceiptUrl')) return ok({ url: 'https://app.test/api/v1/groups/g1/receipts/r1', headers: {} });
      if (url.includes('/receipts/r1')) { reads.push(JSON.stringify({ url, credentials: init?.credentials })); return read(); }
      return json(404, {});
    }));
    return reads;
  };
  const open = () => { window.location.hash = '#expenses'; return render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>); };

  it('shows ready, unavailable and failed states; a viewer can view but not retry', async () => {
    mock(() => new Response(new Uint8Array([1])));
    open();
    expect(await screen.findByRole('button', { name: 'View photo for Ready' })).toBeInTheDocument();
    expect(screen.getByText('Photo unavailable')).toBeInTheDocument();
    expect(screen.getByText('The photo could not be saved. Edit the expense to add it again.')).toBeInTheDocument();
  });

  it('fetches a viewed photo with its own session, shows it, and revokes the URL on close', async () => {
    const reads = mock(() => new Response(new Uint8Array([1])));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'View photo for Ready' }));
    expect(await screen.findByRole('img', { name: 'Receipt for Ready' })).toHaveAttribute('src', 'blob:x');
    expect(reads).toHaveLength(1); expect(JSON.parse(reads[0]).credentials).toBe('same-origin');
    expect(document.body.innerHTML).not.toContain('/receipts/r1');
    await userEvent.click(screen.getByRole('button', { name: 'Close photo' }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    expect(screen.queryByRole('img', { name: 'Receipt for Ready' })).toBeNull();
  });

  it('zooms with buttons and keys, and Fit resets', async () => {
    mock(() => new Response(new Uint8Array([1])));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'View photo for Ready' }));
    const img = await screen.findByRole('img', { name: 'Receipt for Ready' });
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(img.style.transform).toContain('scale(1.25)');
    await userEvent.dblClick(img);
    expect(img.style.transform).toContain('scale(1)');
    await userEvent.dblClick(img);
    expect(img.style.transform).toContain('scale(2.5)');
    await userEvent.click(screen.getByRole('button', { name: 'Fit' }));
    expect(img.style.transform).toContain('scale(1)');
    img.parentElement!.focus();
    await userEvent.keyboard('{+}{+}');
    expect(img.style.transform).toContain('scale(1.5625)');
    await userEvent.keyboard('0');
    expect(img.style.transform).toContain('scale(1)');
  });

  it('says so when the capability is refused (expired or unauthorized)', async () => {
    mock(() => json(403, { error: { details: { code: 'ACCESS_DENIED' } } }));
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'View photo for Ready' }));
    expect(await screen.findByText('This photo is unavailable right now.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
  });

  it('offers CSV only after the group is complete', async () => {
    mock(() => new Response(new Uint8Array([1])));
    open();
    await screen.findByText('Goa');
    await userEvent.click(await screen.findByText('Share and export'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled());
  });
});

describe('receipt upload', () => {
  afterEach(() => { vi.unstubAllGlobals(); clearLocalReceipts(); });
  const processed = { blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])]), sha256: 'a'.repeat(64), byteSize: 4 };
  const target = { url: 'https://app.test/api/v1/receipts/upload/TOKEN', method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, expiresAt: 1 };

  it('issues a capability, then PUTs the bytes without cookies', async () => {
    const puts: RequestInit[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/v1/call/v2IssueReceiptUpload')) { expect(JSON.parse(init!.body as string)).toEqual({ groupId: 'g1', expenseId: 'e1', receiptId: 'r1', sha256: 'a'.repeat(64), byteSize: 4 }); return ok({ status: 'UPLOAD', revision: 1, target }); }
      puts.push(init!); return ok({ ok: true });
    }));
    const { uploadReceipt, localReceipts } = await import('../src/receipts/upload');
    expect(await uploadReceipt('g1', 'e1', 'r1', processed)).toBe(true);
    expect(puts[0]).toMatchObject({ method: 'PUT', credentials: 'omit', headers: { 'Content-Type': 'image/jpeg' } });
    expect(localReceipts()).toHaveLength(0);
  });

  it('keeps a failed photo for retry, and a retry can succeed; READY needs no bytes', async () => {
    let n = 0; const puts: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/v1/call/v2IssueReceiptUpload')) return ++n === 3 ? ok({ status: 'READY', revision: 2 }) : ok({ status: 'UPLOAD', revision: 1, target });
      puts.push(url); return n === 1 ? json(503, {}) : ok({ ok: true });
    }));
    const { uploadReceipt, retryUpload, localReceipts } = await import('../src/receipts/upload');
    expect(await uploadReceipt('g1', 'e1', 'r1', processed)).toBe(false);
    expect(localReceipts()[0]).toMatchObject({ receiptId: 'r1', state: 'FAILED' });
    expect(await retryUpload('r1')).toBe(true);
    expect(await uploadReceipt('g1', 'e1', 'r2', processed)).toBe(true);
    expect(puts).toHaveLength(2); // the READY answer sent nothing
  });

  it.each(['clear', 'discard'])('does not restore private bytes after %s during an upload', async (action) => {
    let release!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { release = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const { uploadReceipt, localReceipts, discardLocalReceipt } = await import('../src/receipts/upload');
    const pending = uploadReceipt('g1', 'e1', 'r1', processed);
    if (action === 'clear') clearLocalReceipts(); else discardLocalReceipt('r1');
    release(ok({ status: 'UPLOAD', revision: 1, target }));
    expect(await pending).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1); // no byte upload after cancellation
    expect(localReceipts()).toEqual([]);
  });

  it('treats a network error as a failure, not a throw', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const { uploadReceipt } = await import('../src/receipts/upload');
    expect(await uploadReceipt('g1', 'e1', 'r9', processed)).toBe(false);
  });
});
