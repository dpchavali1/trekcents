import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionProvider } from '../src/auth/session';
import { candidateFromText, duplicateOf, prefillFromCandidate, rejectionMessage } from '../src/capture/candidate';
import { clearStores } from '../src/groups/store';
import { setLanguage } from '../src/i18n';
import { ReceiptError, assertSafeImage, processReceipt, sniffDimensions, type Codec } from '../src/receipts/process';
import { createTestRouter } from '../src/routes/router';
import { emptyEntry } from '../../src/features/expenses/entryForm';
import { parseSharedText } from '../../src/share/parser';
import bank from '../../tests/share/fixtures/bank-messages.json';
import receipts from '../../tests/share/fixtures/receipt-formats.json';

vi.mock('../src/receipts/ocrImage', async (original) => ({ ...await original<any>(), readReceiptFile: vi.fn(async () => ['Starbucks', 'Total INR 250.00', '2026-02-03']) }));
const real = () => vi.importActual<typeof import('../src/receipts/ocrImage')>('../src/receipts/ocrImage');

const fixture = (id: string) => (bank as any[]).find((b) => b.id === id).text as string;
const rejectedText = (reason: string) => (bank as any[]).find((b) => b.expected?.rejectedReason === reason).text as string;
const base = emptyEntry('2026-02-01', 'a');

describe('parser -> prefill', () => {
  it('maps amount, merchant and date from a shared fixture, in the group currency', () => {
    const c = parseSharedText(fixture('axis-01'), 'c1', 1);
    const p = prefillFromCandidate(c, base, 'INR')!;
    expect(p.entry).toMatchObject({ amountText: '131', description: 'Swiggy Limi', expenseDate: '2025-10-05', paidCurrency: null, payerId: 'a' });
    expect(p.needsCurrencyConfirm).toBe(false);
  });
  it('another currency becomes the paid currency with the rate left blank, and an assumed one must be confirmed', () => {
    const text = (receipts as any).supported.find((r: any) => r.id === 'uber-us').text;
    const c = candidateFromText(text, 'TEXT');
    expect(c.currencyAssumed).toBe(true);
    const p = prefillFromCandidate(c, base, 'INR')!;
    expect(p.entry).toMatchObject({ amountText: '49.96', paidCurrency: 'USD', rateText: '' });
    expect(p.needsCurrencyConfirm).toBe(true);
    expect(prefillFromCandidate(c, base, 'INR', 'EUR')!.entry.paidCurrency).toBe('EUR');
    expect(prefillFromCandidate(c, base, 'USD', 'USD')!.entry.paidCurrency).toBeNull();
  });
  it('OTP, refund, incoming and card-payment texts are not prefilled and say why', () => {
    for (const [reason, word] of [['OTP', 'verification code'], ['REFUND', 'refund'], ['INCOMING', 'received'], ['CARD_PAYMENT', 'card bill']] as const) {
      const c = parseSharedText(rejectedText(reason), 'c', 1);
      expect(c.rejectedReason).toBe(reason);
      expect(prefillFromCandidate(c, base, 'INR')).toBeNull();
      expect(rejectionMessage(reason)).toContain(word);
    }
  });
  it('flags a possible duplicate of a live expense, advisory only', () => {
    const p = prefillFromCandidate(parseSharedText(fixture('axis-01'), 'c1', 1), base, 'INR')!;
    const e = (d: string, deletedAt?: number) => ({ expenseId: 'e1', description: 'Swiggy', expenseDate: d, originalAmountMinor: 13100, originalCurrencyCode: 'INR', deletedAt });
    expect(duplicateOf(p, 'INR', [e('2025-10-05')])?.expenseId).toBe('e1');
    expect(duplicateOf(p, 'INR', [e('2025-10-05', 9)])).toBeNull();
  });
});

describe('image limits', () => {
  const png = (w: number, h: number) => {
    const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); b.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
    new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
    return new File([b], 'a.png', { type: 'image/png' });
  };
  const jpeg = (w: number, h: number) => {
    const b = new Uint8Array(30); b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
    return new File([b], 'a.jpg', { type: 'image/jpeg' });
  };
  const fake = (w: number, h: number): Codec & { decoded: number } => {
    const c = { decoded: 0, decode: async () => { c.decoded++; return { width: w, height: h, close() {}, encode: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: 'image/jpeg' }) }; } };
    return c;
  };
  it('reads PNG and JPEG sizes from the header', async () => {
    expect(await sniffDimensions(png(3000, 4000))).toEqual({ width: 3000, height: 4000 });
    expect(await sniffDimensions(jpeg(1200, 800))).toEqual({ width: 1200, height: 800 });
    expect(await sniffDimensions(new File(['hello'], 'a.txt'))).toBeNull();
  });
  it('refuses more than 50 MP or 12,000 px on a side, from the header and before any decode', async () => {
    for (const f of [png(8000, 8000), png(13_000, 100), jpeg(7200, 7200)]) {
      const codec = fake(10, 10);
      await expect(processReceipt(f, codec)).rejects.toMatchObject({ problem: 'TOO_MANY_PIXELS' });
      expect(codec.decoded).toBe(0);
    }
    await expect(assertSafeImage(png(12_000, 4000))).resolves.toBeUndefined(); // 48 MP, exactly at the edge cap
  });
  it('checks the decoded size too, when the header was not recognised', async () => {
    await expect(processReceipt(new File([new Uint8Array(8)], 'x.png', { type: 'image/png' }), fake(9000, 6000))).rejects.toMatchObject({ problem: 'TOO_MANY_PIXELS' });
    await expect(processReceipt(new File([new Uint8Array(8)], 'x.png', { type: 'image/png' }), fake(12_001, 10))).rejects.toBeInstanceOf(ReceiptError);
    await expect(processReceipt(new File([new Uint8Array(8)], 'x.png', { type: 'image/png' }), fake(4000, 3000))).resolves.toBeTruthy();
  });
});

describe('OCR image', () => {
  const codec = (w: number, h: number) => {
    const seen = { full: [] as number[][], bands: [] as number[][] };
    const c: Codec = { decode: async () => ({ width: w, height: h, close() {}, encode: async (ew, eh) => { seen.full.push([ew, eh]); return new Blob(['f']); }, encodeBand: async (ew, _eh, top, bh) => { seen.bands.push([ew, top, bh]); return new Blob(['b']); } }) };
    return { c, seen };
  };
  const file = new File([new Uint8Array(8)], 'r.png', { type: 'image/png' });
  it('plans a tall receipt as full-width bands that cover it, and a normal photo as one pass', async () => {
    const { planOcrImage } = await real();
    const tall = planOcrImage(1080, 5500);
    expect(tall.width).toBe(1080);
    expect(tall.bands.length).toBeGreaterThan(1);
    expect(tall.bands[0].top).toBe(0);
    const last = tall.bands[tall.bands.length - 1];
    expect(last.top + last.height).toBe(tall.height);
    for (let i = 1; i < tall.bands.length; i++) expect(tall.bands[i].top).toBeLessThan(tall.bands[i - 1].top + tall.bands[i - 1].height); // overlap, no gap
    expect(planOcrImage(4000, 3000)).toMatchObject({ width: 3200, height: 2400, bands: [{ top: 0, height: 2400 }] });
    expect(planOcrImage(800, 600).width).toBe(800); // never upscaled
  });
  it('reads a tall image band by band from the original, not from a 2000 px downscale of the whole', async () => {
    const { readReceiptFile } = await real();
    const { c, seen } = codec(1080, 5500);
    let n = 0;
    const lines = await readReceiptFile(file, c, async () => [`line ${n++}`]);
    expect(seen.full).toHaveLength(0);
    expect(seen.bands.length).toBeGreaterThan(1);
    expect(seen.bands.every(([w]) => w === 1080)).toBe(true);
    expect(lines).toHaveLength(seen.bands.length);
  });
  it('refuses an oversize image without reading it', async () => {
    const { readReceiptFile } = await real();
    const read = vi.fn(async () => ['x']);
    await expect(readReceiptFile(file, codec(13_000, 500).c, read)).rejects.toMatchObject({ problem: 'TOO_MANY_PIXELS' });
    expect(read).not.toHaveBeenCalled();
  });
  it('makes no network call while reading and parsing', async () => {
    const { readReceiptFile } = await real();
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    try {
      const lines = await readReceiptFile(file, codec(1080, 5500).c, async () => ['Starbucks', 'Total INR 250.00']);
      expect(parseSharedText(lines!.join('\n'), 'c', 1).amountText).toBe('250.00');
      await readReceiptFile(file, codec(800, 600).c); // the real reader: no Worker in jsdom, so it gives up without fetching
    } finally { vi.unstubAllGlobals(); xhr.mockRestore(); delete (navigator as any).sendBeacon; }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    expect(beacon).not.toHaveBeenCalled();
  });
});

// ---- the group view ----
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { data });
const grp = { name: 'Goa', groupCurrencyCode: 'INR', currencyExponent: 2, accountingTimeZone: 'UTC', accountingStartDate: '2026-01-01' };
const person = (id: string, claimedByUid?: string) => ({ participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-01-01', joiningPolicy: 'RETROACTIVE', isActive: true, claimedByUid, revision: 1 });
const lunch = { expenseId: 'e1', description: 'Starbucks', expenseDate: '2026-02-03', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 25000, originalAmountMinor: 25000, originalCurrencyCode: 'INR', originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, categoryId: 'food', categorySource: 'AUTO', revision: 1 };
const feed = { items: [{ seq: 1, entityType: 'group', doc: grp }, { seq: 2, entityType: 'participant', doc: person('a', 'u1') }, { seq: 3, entityType: 'participant', doc: person('b') }, { seq: 4, entityType: 'expense', doc: lunch }], nextSeq: 4, hasMore: false };

function mockApi(role: string) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/v1/auth/session') return ok({ uid: 'u1', email: 'a@b.co', csrfToken: 'tok' });
    if (url === '/api/v1/auth/logout') return ok({ ok: true });
    if (url === '/api/v1/me/groups') return ok([{ groupId: 'g1', role, revoked: false, members: 2 }]);
    if (url.includes('/changes')) return ok(feed);
    const m = /\/v1\/call\/(\w+)/.exec(url);
    if (m && m[1] === 'v2ListInvites') return ok([]);
    if (m && (['v2ListRequests', 'v2ListMembers', 'v2ListGuestLinks', 'v2ListSettlementRequests'].includes(m[1]))) return json(403, { error: { details: {} } });
    if (m) { calls.push(m[1]); return ok({}); }
    return json(404, {});
  }));
  return calls;
}
const open = async () => {
  window.location.hash = '#expenses';
  render(<SessionProvider><RouterProvider router={createTestRouter('/groups/g1')} /></SessionProvider>);
  await screen.findByText('Goa');
};
const setClipboard = (readText?: () => Promise<string>) => Object.defineProperty(navigator, 'clipboard', { value: readText ? { readText } : undefined, configurable: true });
beforeEach(() => { setLanguage('en'); clearStores(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setClipboard(); });

describe('capture in the group view', () => {
  it('offers labelled Upload receipt and Paste transaction buttons to writers only', async () => {
    mockApi('viewer'); await open();
    await screen.findByText('Starbucks');
    expect(screen.queryByRole('button', { name: 'Upload receipt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Paste transaction' })).toBeNull();
    cleanup(); clearStores(); mockApi('editor'); await open();
    expect(await screen.findByRole('button', { name: 'Upload receipt' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paste transaction' })).toBeInTheDocument();
  });

  it('reads the clipboard only when Paste from clipboard is tapped, then prefills the normal form; nothing is saved until Save', async () => {
    const calls = mockApi('editor');
    const readText = vi.fn(async () => fixture('axis-01'));
    setClipboard(readText);
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    await userEvent.click(within(panel).getByLabelText('Transaction text')); // focusing the box must not read it either
    expect(readText).not.toHaveBeenCalled();
    await userEvent.click(within(panel).getByRole('button', { name: 'Paste from clipboard' }));
    expect(readText).toHaveBeenCalledTimes(1);
    expect(within(panel).getByLabelText('Transaction text')).toHaveValue(fixture('axis-01'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Read text' }));
    expect(await within(panel).findByText('Swiggy Limi')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Continue to expense' }));
    const form = await screen.findByRole('dialog', { name: /expense/i });
    expect(within(form).getByLabelText('Amount')).toHaveValue('131');
    expect(within(form).getByLabelText('Description')).toHaveValue('Swiggy Limi');
    expect(within(form).getByLabelText('Date')).toHaveValue('2025-10-05');
    expect(calls).toEqual([]);
    await userEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls).toEqual(['v2CreateExpense']));
  });

  it('keeps typed text and explains when the clipboard is denied, empty or unavailable', async () => {
    mockApi('editor');
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    const box = within(panel).getByLabelText('Transaction text');
    await userEvent.type(box, 'typed by hand');
    const tap = () => userEvent.click(within(panel).getByRole('button', { name: 'Paste from clipboard' }));
    setClipboard(async () => { throw new DOMException('no', 'NotAllowedError'); });
    await tap();
    expect(await within(panel).findByRole('alert')).toHaveTextContent('did not allow reading the clipboard');
    setClipboard(async () => '   ');
    await tap();
    expect(await within(panel).findByRole('alert')).toHaveTextContent('clipboard is empty');
    setClipboard();
    await tap();
    expect(await within(panel).findByRole('alert')).toHaveTextContent('does not allow reading the clipboard');
    expect(box).toHaveValue('typed by hand');
  });

  it('caps pasted text length', async () => {
    mockApi('editor');
    setClipboard(async () => 'x'.repeat(20_000));
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Paste from clipboard' }));
    expect((within(panel).getByLabelText('Transaction text') as HTMLTextAreaElement).value).toHaveLength(8000);
    expect(within(panel).getByLabelText('Transaction text')).toHaveAttribute('maxlength', '8000');
  });

  it('does not prefill an OTP and says why; Add expense yourself opens the empty form', async () => {
    mockApi('editor'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    fireEvent.change(within(panel).getByLabelText('Transaction text'), { target: { value: rejectedText('OTP') } });
    await userEvent.click(within(panel).getByRole('button', { name: 'Read text' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('verification code');
    expect(within(panel).queryByRole('button', { name: 'Continue to expense' })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Add expense yourself' }));
    expect(within(await screen.findByRole('dialog', { name: /expense/i })).getByLabelText('Amount')).toHaveValue('');
  });

  it('blocks continuing on an assumed currency until it is confirmed, and warns about a duplicate', async () => {
    mockApi('editor'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    fireEvent.change(within(panel).getByLabelText('Transaction text'), { target: { value: 'Starbucks\nTotal $49.96\n2026-02-03' } });
    await userEvent.click(within(panel).getByRole('button', { name: 'Read text' }));
    expect(await within(panel).findByText(/was read as USD/)).toBeInTheDocument();
    const go = within(panel).getByRole('button', { name: 'Continue to expense' });
    expect(go).toBeDisabled();
    await userEvent.click(within(panel).getByLabelText('The currency is correct'));
    expect(go).toBeEnabled();
    await userEvent.selectOptions(within(panel).getByLabelText('Currency'), 'INR');
    expect(go).toBeDisabled(); // changing the currency asks again
  });

  it('shows the duplicate warning in the review for an INR text that matches a live expense', async () => {
    mockApi('editor'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    const panel = screen.getByRole('dialog', { name: 'Paste transaction' });
    fireEvent.change(within(panel).getByLabelText('Transaction text'), { target: { value: 'Spent INR 250\nAxis Bank Card no. XX0818\n03-02-26 09:43:27 IST\nStarbucks\nAvl Limit: INR 1000.00' } });
    await userEvent.click(within(panel).getByRole('button', { name: 'Read text' }));
    expect(await within(panel).findByText(/already in this group/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'Continue to expense' })).toBeEnabled(); // advisory only
  });

  it('upload: a dropped image is read on this device and prefills the form without attaching it', async () => {
    mockApi('editor'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Upload receipt' }));
    const panel = screen.getByRole('dialog', { name: 'Upload receipt' });
    const input = within(panel).getByLabelText('Drop a receipt image here, or choose a file');
    expect(input).toHaveAttribute('type', 'file');
    fireEvent.drop(input.closest('label')!, { dataTransfer: { files: [new File([new Uint8Array(8)], 'r.png', { type: 'image/png' })] } });
    expect(await within(panel).findByText('250.00')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'Continue to expense' }));
    const form = await screen.findByRole('dialog', { name: /expense/i });
    expect(within(form).getByLabelText('Amount')).toHaveValue('250.00');
    expect(within(form).queryByText(/Photo ready/)).toBeNull();
  });

  it('drops the capture and its text when the user signs out', async () => {
    mockApi('editor'); await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Paste transaction' }));
    fireEvent.change(screen.getByLabelText('Transaction text'), { target: { value: 'secret bank text 500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign out', hidden: true }));
    await waitFor(() => expect(screen.queryByLabelText('Transaction text')).toBeNull());
    expect(document.body).not.toHaveTextContent('secret bank text');
  });
});
