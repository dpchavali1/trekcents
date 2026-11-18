import { afterEach, expect, it, vi } from 'vitest';
import type { ReceiptVault, VaultRecord } from '../src/receipts/vault';

// The vault outlives the module, as IndexedDB outlives a page reload.
const rows = new Map<string, VaultRecord>();
const vault: ReceiptVault = {
  put: async (r) => { rows.set(r.receiptId, r); },
  remove: async (id) => { rows.delete(id); },
  load: async (uid) => [...rows.values()].filter((r) => r.uid === uid),
  clear: async () => { rows.clear(); },
};
const processed = { blob: new Blob([new Uint8Array([255, 216, 255, 1])]), byteSize: 4, sha256: 'a'.repeat(64) };
const calls: string[] = [];
const stubServer = (status: number) => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
  calls.push(url);
  return new Response(JSON.stringify(status === 200 ? { data: { status: 'READY' } } : { error: { details: {} } }), { status });
}));
/** A fresh module instance: everything held only in memory is gone, like after a reload. */
const reload = async () => {
  vi.resetModules();
  const m = await import('../src/receipts/upload');
  m.setReceiptVault(vault);
  return m;
};
afterEach(() => { vi.unstubAllGlobals(); rows.clear(); calls.length = 0; });

it('keeps a photo waiting for approval, and a failed upload, across a reload of the page', async () => {
  let m = await reload();
  await m.restoreLocalReceipts('u1');
  m.holdForApproval({ groupId: 'g1', expenseId: 'e1', receiptId: 'held1', requestId: 'q1', processed });
  stubServer(503);
  expect(await m.uploadReceipt('g1', 'e2', 'up1', processed)).toBe(false);

  m = await reload();
  expect(m.heldReceipts()).toHaveLength(0);
  stubServer(200);
  await m.restoreLocalReceipts('u1');
  expect(m.heldReceipts().map((h) => h.receiptId)).toEqual(['held1']);
  // The unsent photo resumes on its own and leaves the vault once the server has it.
  await vi.waitFor(() => expect(rows.has('up1')).toBe(false));
  expect(calls.some((u) => u.includes('v2IssueReceiptUpload'))).toBe(true);

  // Approval days later still finds the bytes and uploads them.
  m.settleHeldReceipts('g1', [{ requestId: 'q1', status: 'approved', payload: { expense: { receiptId: 'held1' } } }]);
  await vi.waitFor(() => expect(rows.size).toBe(0));
});

it('drops the vault on sign-out and never restores one account’s photos for another', async () => {
  let m = await reload();
  await m.restoreLocalReceipts('u1');
  m.holdForApproval({ groupId: 'g1', expenseId: 'e1', receiptId: 'held1', requestId: 'q1', processed });
  m.settleHeldReceipts('g1', [{ requestId: 'q1', status: 'rejected' }]);
  expect(rows.size).toBe(0);

  m.holdForApproval({ groupId: 'g1', expenseId: 'e1', receiptId: 'held2', requestId: 'q2', processed });
  m = await reload();
  await m.restoreLocalReceipts('u2');
  expect(m.heldReceipts()).toHaveLength(0);
  m.clearLocalReceipts();
  await vi.waitFor(() => expect(rows.size).toBe(0));
});

it('an expired session keeps the photos on the device for the same account; a sign-out removes them', async () => {
  let m = await reload();
  await m.restoreLocalReceipts('u1');
  m.holdForApproval({ groupId: 'g1', expenseId: 'e1', receiptId: 'held1', requestId: 'q1', processed });

  m.clearLocalReceipts({ keepVault: true }); // session expired
  expect(m.heldReceipts()).toHaveLength(0);
  m = await reload();
  await m.restoreLocalReceipts('u1');
  expect(m.heldReceipts().map((h) => h.receiptId)).toEqual(['held1']);

  m.clearLocalReceipts(); // explicit sign-out
  await vi.waitFor(() => expect(rows.size).toBe(0));
});

it('a refused upload (412) keeps the photo unless the server then says it has it', async () => {
  const m = await reload();
  await m.restoreLocalReceipts('u1');
  let verdict = 'PENDING';
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    if (url.includes('v2IssueReceiptUpload')) {
      const pending = calls.filter((u) => u.includes('v2IssueReceiptUpload')).length === 1 || verdict === 'PENDING';
      return new Response(JSON.stringify({ data: pending ? { status: 'PENDING', target: { url: 'https://up.example/put', headers: {} } } : { status: 'READY' } }), { status: 200 });
    }
    return new Response('', { status: 412 });
  }));
  expect(await m.uploadReceipt('g1', 'e1', 'r412', processed)).toBe(false);
  expect(rows.has('r412')).toBe(true);
  expect(calls.filter((u) => u.includes('v2IssueReceiptUpload'))).toHaveLength(2);

  calls.length = 0;
  verdict = 'READY';
  expect(await m.uploadReceipt('g1', 'e1', 'r412b', processed)).toBe(true);
  expect(rows.has('r412b')).toBe(false);
});
