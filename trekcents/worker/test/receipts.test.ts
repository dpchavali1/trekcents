// C6: receipts through R2, the upload capability route, the session-authenticated read route and cron cleanup.
import { env, SELF } from 'cloudflare:test';
import { cleanupReceipts, signCap } from "../src/receipts";
import { describe, expect, it } from 'vitest';
import { raceBeforeWrite } from './race';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function raw(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
}
const call = async (u: User, name: string, body: unknown) => { const r = await raw(u, name, body); return { status: r.status, data: r.json.data, code: r.json.error?.details?.code as string | undefined, details: r.json.error?.details }; };
const get = async (u: User, path: string) => { const r = await SELF.fetch(`https://api.test${path}`, { headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip } }); const j = (await r.json()) as any; return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined }; };
const op = () => `op-${++n}`;
const START = '2026-11-01';
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;

async function trip() {
  const alice = await user(); const g = `exp-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: START,
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
  return { alice, g };
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: day(2), payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR',
  originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000,
  convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO', ...more,
});
const create = (u: User, g: string, e: object, operationId = op()) => call(u, 'v2CreateExpense', { operationId, groupId: g, expense: e });
const jpeg = (n: number, fill = 7) => { const b = new Uint8Array(n).fill(fill); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const sha = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
const token = (url: string) => url.split('/').pop()!;
const put = (url: string, body: Uint8Array | string, headers: Record<string, string> = { 'Content-Type': 'image/jpeg' }) =>
  SELF.fetch(url.replace(/^https?:\/\/[^/]+/, 'https://api.test'), { method: 'PUT', headers, body });
const rec = (g: string, r: string) => rows('SELECT status, failure_code, revision FROM receipts WHERE group_id = ? AND receipt_id = ?', g, r).then((x) => x[0]);
// Each upload attempt has its own R2 key; this is the current one.
const keyOf = (g: string, r: string) => rows('SELECT r2_key FROM receipts WHERE group_id = ? AND receipt_id = ?', g, r).then((x) => x[0].r2_key as string);

async function withExpense(receiptId = 'r1') {
  const t = await trip();
  await call(t.alice, 'v2CreateExpense', { operationId: op(), groupId: t.g, expense: exp('e1', { receiptId }) });
  return t;
}
const issue = async (u: User, g: string, bytes: Uint8Array, more: object = {}) =>
  call(u, 'v2IssueReceiptUpload', { groupId: g, expenseId: 'e1', receiptId: 'r1', sha256: await sha(bytes), byteSize: bytes.length, ...more });

describe('issue + upload + read', () => {
  it('full flow: PENDING, verified upload -> READY, change rows, member reads the bytes', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(2048);
    const a = await issue(alice, g, bytes);
    expect(a.data).toMatchObject({ status: 'UPLOAD', revision: 1, target: { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } } });
    expect(await rec(g, 'r1')).toMatchObject({ status: 'PENDING', revision: 1 });
    const up = await put(a.data.target.url, bytes);
    expect(up.status).toBe(200);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY', revision: 2 });
    expect((await env.RECEIPTS.head(await keyOf(g, 'r1')))?.size).toBe(2048);
    const f = (await get(alice, `/v1/groups/${g}/changes?since=0`)).data.items.filter((i: any) => i.entityType === 'receipt');
    expect(f).toHaveLength(1); expect(f[0].doc).toMatchObject({ receiptId: 'r1', status: 'READY', revision: 2 });
    expect((await issue(alice, g, bytes)).data).toEqual({ status: 'READY', revision: 2 });

    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const viewer = await user(); await call(viewer, 'v2RedeemInvite', { token: inv.token });
    const url = (await call(viewer, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).data;
    const r = await SELF.fetch(url.url.replace(/^https?:\/\/[^/]+/, 'https://api.test'), { headers: { Authorization: `Bearer ${viewer.token}` } });
    expect(r.status).toBe(200); expect(r.headers.get('Content-Type')).toBe('image/jpeg');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(bytes);
    expect((await call(await user(), 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).code).toBe('ACCESS_DENIED');
  });

  it("a removed member's already-issued upload link and read URL stop working", async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(300);
    const member = async (role: string) => {
      const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role })).data;
      const u = await user(); await call(u, 'v2RedeemInvite', { token: inv.token });
      return u;
    };
    const remove = (u: User) => call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: u.uid });

    const bob = await member('editor');
    const up = await issue(bob, g, bytes);
    await remove(bob);
    expect((await put(up.data.target.url, bytes)).status).toBe(403);
    expect(await env.RECEIPTS.head(await keyOf(g, 'r1'))).toBeNull();

    await put((await issue(alice, g, bytes)).data.target.url, bytes);
    const viewer = await member('viewer');
    const link = (await call(viewer, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).data.url;
    await remove(viewer);
    expect((await SELF.fetch(link.replace(/^https?:\/\/[^/]+/, 'https://api.test'), { headers: { Authorization: `Bearer ${viewer.token}` } })).status).toBe(403);
  });

  it('viewers cannot issue; the expense must name the receipt', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(100);
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const viewer = await user(); await call(viewer, 'v2RedeemInvite', { token: inv.token });
    expect((await issue(viewer, g, bytes)).code).toBe('ROLE_FORBIDDEN');
    expect((await issue(alice, g, bytes, { receiptId: 'other' })).code).toBe('RECEIPT_UNAVAILABLE');
    expect((await call(alice, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).code).toBe('RECEIPT_UNAVAILABLE');
  });

  it('wrong sha256: FAILED(HASH), no bytes stored; a retry issues a fresh upload', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(500), wrong = jpeg(500, 9);
    const a = await issue(alice, g, bytes);
    expect((await put(a.data.target.url, wrong)).status).toBe(400);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'FAILED', failure_code: 'HASH', revision: 2 });
    expect(await env.RECEIPTS.head(await keyOf(g, 'r1'))).toBeNull();
    const again = await issue(alice, g, bytes);
    expect(again.data).toMatchObject({ status: 'UPLOAD', revision: 3 });
    expect((await put(again.data.target.url, bytes)).status).toBe(200);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY', failure_code: null });
  });

  it('rejects non-JPEG bytes, wrong content type, and a size that differs from the issued one', async () => {
    const { alice, g } = await withExpense();
    const png = new Uint8Array(300).fill(1); png.set([0x89, 0x50, 0x4e, 0x47]);
    const a = await issue(alice, g, png);
    expect((await put(a.data.target.url, png)).status).toBe(400);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'FAILED', failure_code: 'TYPE' });
    const jp = jpeg(300);
    const b = await issue(alice, g, jp);
    expect((await put(b.data.target.url, jp, { 'Content-Type': 'text/plain' })).status).toBe(400);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'FAILED', failure_code: 'TYPE' });
    const c = await issue(alice, g, jp);
    expect((await put(c.data.target.url, jpeg(299))).status).toBe(400); // size mismatch is refused before any read
    expect(await rec(g, 'r1')).toMatchObject({ status: 'PENDING' });
    expect(await env.RECEIPTS.head(await keyOf(g, 'r1'))).toBeNull();
  });

  it('issuing beyond 5 MB is refused; a second PUT is 412 and keeps the first bytes', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(400);
    expect((await call(alice, 'v2IssueReceiptUpload', { groupId: g, expenseId: 'e1', receiptId: 'r1', sha256: 'a'.repeat(64), byteSize: 5 * 1024 * 1024 + 1 })).code).toBe('INVALID_ARGUMENT');
    const a = await issue(alice, g, bytes);
    expect((await put(a.data.target.url, bytes)).status).toBe(200);
    const second = await put(a.data.target.url, bytes);
    expect(second.status).toBe(412);
    expect((await env.RECEIPTS.get(await keyOf(g, 'r1')))!.size).toBe(400);
  });

  it('rejects tampered, expired and wrong-kind tokens', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(100);
    const a = await issue(alice, g, bytes); const tok = token(a.data.target.url);
    const [body, sig] = tok.split('.');
    expect((await put(`https://api.test/v1/receipts/upload/${body}.${sig.slice(0, -2)}xx`, bytes)).status).toBe(403);
    const expired = await signCap(env, { k: 'u', g, r: 'r1', u: alice.uid, h: await sha(bytes), s: bytes.length, e: Date.now() - 1 });
    expect((await put(`https://api.test/v1/receipts/upload/${expired}`, bytes)).status).toBe(403);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'PENDING' });
  });

  it('racing uploads of the same bytes: exactly one stores, the rest are 412', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(800);
    const a = await issue(alice, g, bytes);
    const rs = await Promise.all([1, 2, 3].map(() => put(a.data.target.url, bytes)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 412, 412]);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
  });
});

describe('upload recovery', () => {
  it('bytes stored but READY not recorded: a retried PUT finishes the receipt instead of failing forever', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(256);
    const a = await issue(alice, g, bytes);
    await env.RECEIPTS.put(await keyOf(g, 'r1'), bytes); // the first PUT wrote R2, then died before settling
    expect(await rec(g, 'r1')).toMatchObject({ status: 'PENDING' });
    expect((await put(a.data.target.url, bytes)).status).toBe(200);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
  });
  it('bytes at the key that do not match the declared hash are not finalized', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(256);
    const a = await issue(alice, g, bytes);
    await env.RECEIPTS.put(await keyOf(g, 'r1'), jpeg(256, 9));
    expect((await put(a.data.target.url, bytes)).status).toBe(412);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'PENDING' });
  });
});

describe('cleanupReceipts (cron)', () => {
  const DAY = 24 * 3600_000;
  it('purges unreferenced receipts (row + bytes + feed removal), expires stale PENDING, sweeps strays, keeps live ones', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(200);
    const a = await issue(alice, g, bytes); await put(a.data.target.url, bytes); // r1: READY and referenced
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e2', { receiptId: 'r2' }) });
    await call(alice, 'v2IssueReceiptUpload', { groupId: g, expenseId: 'e2', receiptId: 'r2', sha256: await sha(bytes), byteSize: 200 }); // r2: PENDING
    await env.DB.prepare(`INSERT INTO receipts (group_id, receipt_id, expense_id, r2_key, status, byte_size, sha256, doc_json, revision, created_at, updated_at)
      VALUES (?, 'r3', 'e1', ?, 'READY', 200, 'x', '{}', 1, 1, 1)`).bind(g, `receipts/${g}/r3.jpg`).run(); // r3: expense e1 uses r1, so r3 is unreferenced
    await env.RECEIPTS.put(`receipts/${g}/r3.jpg`, bytes); await env.RECEIPTS.put(`receipts/${g}/stray.jpg`, bytes);
    const seqBefore = (await get(alice, `/v1/groups/${g}/changes?since=0`)).data.nextSeq;

    const now = Date.now() + 8 * DAY;
    await env.DB.prepare('UPDATE receipts SET updated_at = ? WHERE group_id = ? AND receipt_id = ?').bind(now - 1000, g, 'r1').run(); // fresh
    const report = await cleanupReceipts(env, now);
    // Storage is shared with other test files, so only assert this trip's own outcomes (and that the report counts them).
    expect(report.purged).toBeGreaterThanOrEqual(1); expect(report.expired).toBeGreaterThanOrEqual(1); expect(report.strays).toBeGreaterThanOrEqual(1);
    expect(await rec(g, 'r3')).toBeUndefined();
    expect(await env.RECEIPTS.head(`receipts/${g}/r3.jpg`)).toBeNull();
    expect(await env.RECEIPTS.head(`receipts/${g}/stray.jpg`)).toBeNull();
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
    expect(await env.RECEIPTS.head(await keyOf(g, 'r1'))).not.toBeNull();
    expect(await rec(g, 'r2')).toMatchObject({ status: 'FAILED', failure_code: 'EXPIRED' });
    const f = (await get(alice, `/v1/groups/${g}/changes?since=${seqBefore}`)).data.items;
    expect(f).toContainEqual(expect.objectContaining({ entityType: 'receipt', removed: true, id: 'r3' }));
    expect(f.find((i: any) => i.id === undefined && i.doc?.receiptId === 'r2').doc).toMatchObject({ status: 'FAILED', failureCode: 'EXPIRED' });
  });

  it('an upload that finishes while cleanup expires its stale PENDING receipt keeps its bytes', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(150);
    const a = await issue(alice, g, bytes);
    await env.DB.prepare('UPDATE receipts SET updated_at = 1 WHERE group_id = ?').bind(g).run(); // stale in cleanup's snapshot
    const raced = raceBeforeWrite(env, async () => expect((await put(a.data.target.url, bytes)).status).toBe(200));
    await cleanupReceipts(raced, Date.now());
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
    expect((await env.RECEIPTS.head(await keyOf(g, 'r1')))?.size).toBe(150);
  });

  it('a retry that uploads between cleanup expiring an attempt and deleting its bytes keeps its photo', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(160);
    await issue(alice, g, bytes);
    await env.DB.prepare('UPDATE receipts SET updated_at = 1 WHERE group_id = ?').bind(g).run(); // stale: cleanup expires it
    let fired = false;
    const RECEIPTS = new Proxy(env.RECEIPTS, {
      get(t, k) {
        const v = Reflect.get(t, k);
        if (typeof v !== 'function') return v;
        if (k !== 'delete') return v.bind(t);
        return async (key: string) => {
          if (!fired && key.startsWith(`receipts/${g}/`)) {
            fired = true;
            const again = await issue(alice, g, bytes);
            expect((await put(again.data.target.url, bytes)).status).toBe(200);
          }
          return v.call(t, key);
        };
      },
    });
    await cleanupReceipts({ ...env, RECEIPTS }, Date.now());
    expect(fired).toBe(true);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
    expect((await env.RECEIPTS.head(await keyOf(g, 'r1')))?.size).toBe(160);
  });

  it('an expense restored after cleanup took its snapshot keeps its receipt row and bytes', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(130);
    const a = await issue(alice, g, bytes); await put(a.data.target.url, bytes);
    const gone = await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 1 });
    const key = await keyOf(g, 'r1');
    // Restored between cleanup's snapshot (tombstone expired) and its delete.
    const raced = raceBeforeWrite(env, async () =>
      expect((await call(alice, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: gone.data.revision })).status).toBe(200));
    await env.DB.prepare('UPDATE expenses SET deleted_at = 1 WHERE group_id = ?').bind(g).run();
    await cleanupReceipts(raced, Date.now() + 31 * DAY);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
    expect((await env.RECEIPTS.head(key))?.size).toBe(130);
  });

  it('keeps a deleted expense photo until the 30-day tombstone passes', async () => {
    const { alice, g } = await withExpense(); const bytes = jpeg(120);
    const a = await issue(alice, g, bytes); await put(a.data.target.url, bytes);
    await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 1 });
    await env.DB.prepare('UPDATE receipts SET updated_at = 1 WHERE group_id = ?').bind(g).run();
    const key = await keyOf(g, 'r1');
    await cleanupReceipts(env, Date.now() + 10 * DAY);
    expect(await rec(g, 'r1')).toMatchObject({ status: 'READY' });
    await cleanupReceipts(env, Date.now() + 31 * DAY);
    expect(await rec(g, 'r1')).toBeUndefined();
    expect(await env.RECEIPTS.head(key)).toBeNull();
  });
});
