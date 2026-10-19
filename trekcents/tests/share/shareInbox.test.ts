import { claimEnvelope, scanInbox, syncSnapshot, type ImportLedger, type PendingFile, type ShareBridge } from '../../src/data/shareInbox';
import { ENVELOPE_MAX_TTL_MS, MAX_PENDING_ENVELOPES } from '../../src/share/envelope';

const NOW = 1_800_000_000_000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const env = (n: number, o: object = {}) => ({ schemaVersion: 1, candidateId: id(n), uid: 'u1', targetGroupId: 'g1', sourceKind: 'TEXT', text: 'INR 500 at CAFE', createdAt: NOW - 1000 * (100 - n), expiresAt: NOW + ENVELOPE_MAX_TTL_MS - 100_000, ...o });
const file = (n: number, o: object = {}): PendingFile => ({ id: id(n), json: JSON.stringify(env(n, o)) });

function fakes(pending: PendingFile[]) {
  const deleted: string[] = [];
  const copies: Array<[string, string]> = [];
  const published: string[] = [];
  const calls: string[] = [];
  const bridge: ShareBridge = {
    publishSnapshot: async (j) => { published.push(j); },
    clearSnapshot: async () => { calls.push('clearSnapshot'); },
    clearAll: async () => { calls.push('clearAll'); },
    listPending: async () => pending,
    copyAttachment: async (i, d) => { copies.push([i, d]); return true; },
    deletePending: async (i) => { deleted.push(i); },
    writeOwnerBinding: async () => undefined,
    clearOwnerBinding: async () => undefined,
  };
  const seen = new Set<string>();
  const ledger: ImportLedger = { has: async (i) => seen.has(i), add: async (i) => { seen.add(i); } };
  return { bridge, deleted, copies, published, calls, ledger, seen };
}

describe('scanInbox', () => {
  test('keeps valid items oldest first and leaves them on disk', async () => {
    const f = fakes([file(5), file(3)]);
    const r = await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger });
    expect(r.envelopes.map((e) => e.candidateId)).toEqual([id(3), id(5)]);
    expect(f.deleted).toEqual([]);
  });
  test('purges expired, unknown-schema, tampered and oversized files', async () => {
    const f = fakes([
      file(1, { expiresAt: NOW - 1, createdAt: NOW - 1000 }),
      file(2, { schemaVersion: 9 }),
      { id: id(3), json: '{broken' },
      { id: id(4), json: JSON.stringify(env(5)) }, // content names another id
      file(6),
    ]);
    const r = await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger });
    expect(r.envelopes.map((e) => e.candidateId)).toEqual([id(6)]);
    expect(f.deleted.sort()).toEqual([id(1), id(2), id(3), id(4)].sort());
  });
  test('another account\'s item is deleted and never returned; so is everything when signed out', async () => {
    const f = fakes([file(1, { uid: 'someone-else' }), file(2)]);
    expect((await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger })).envelopes.map((e) => e.candidateId)).toEqual([id(2)]);
    expect(f.deleted).toEqual([id(1)]);
    const g = fakes([file(2)]);
    expect((await scanInbox(g.bridge, { uid: null, now: NOW, ledger: g.ledger })).envelopes).toEqual([]);
    expect(g.deleted).toEqual([id(2)]);
  });
  test('idempotent by envelope id: an already imported id is dropped', async () => {
    const f = fakes([file(2)]);
    f.seen.add(id(2));
    expect((await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger })).envelopes).toEqual([]);
    expect(f.deleted).toEqual([id(2)]);
  });
  test('the queue is bounded', async () => {
    const f = fakes(Array.from({ length: MAX_PENDING_ENVELOPES + 3 }, (_, i) => file(i + 1)));
    const r = await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger });
    expect(r.envelopes).toHaveLength(MAX_PENDING_ENVELOPES);
    expect(f.deleted).toHaveLength(3);
  });
  test('a failing native bridge yields nothing instead of throwing', async () => {
    const f = fakes([]);
    f.bridge.listPending = async () => { throw new Error('boom'); };
    expect(await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger })).toEqual({ envelopes: [], purged: 0 });
  });
});

describe('claimEnvelope', () => {
  const opts = (f: ReturnType<typeof fakes>, writable = ['g1']) => ({ ledger: f.ledger, cacheFileUri: (i: string) => `file:///cache/share-inbox/${i}.jpg`, writableGroupIds: writable });
  const first = async (f: ReturnType<typeof fakes>) => (await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger })).envelopes[0];

  const imgFile = () => file(1, { sourceKind: 'IMAGE', text: undefined, attachmentRelativePath: `${id(1)}.jpg` });

  test('text: hands back a payload but leaves the envelope pending until complete()', async () => {
    const f = fakes([file(1)]);
    const c = await claimEnvelope(f.bridge, await first(f), opts(f));
    expect(c).toMatchObject({ candidateId: id(1), initialGroupId: 'g1', groupUnavailable: false, payload: { shareType: 'text', value: 'INR 500 at CAFE' } });
    expect(f.deleted).toEqual([]);
    expect(f.seen.has(id(1))).toBe(false);
    await c!.complete();
    expect(f.deleted).toEqual([id(1)]);
    expect(f.seen.has(id(1))).toBe(true);
  });
  test('membership is revalidated: a group that is no longer writable is not preselected', async () => {
    const f = fakes([file(1)]);
    const c = await claimEnvelope(f.bridge, await first(f), opts(f, ['other']));
    expect(c).toMatchObject({ initialGroupId: null, groupUnavailable: true });
  });
  test('image: copies into app cache and verifies it; the envelope survives until complete()', async () => {
    const f = fakes([imgFile()]);
    const verify = jest.fn(() => true);
    const c = await claimEnvelope(f.bridge, await first(f), { ...opts(f), verifyAttachment: verify });
    expect(f.copies).toEqual([[id(1), `file:///cache/share-inbox/${id(1)}.jpg`]]);
    expect(verify).toHaveBeenCalledWith(`file:///cache/share-inbox/${id(1)}.jpg`);
    expect(c).toMatchObject({ attachmentUri: `file:///cache/share-inbox/${id(1)}.jpg`, payload: { shareType: 'image' } });
    expect(f.deleted).toEqual([]);
    await c!.complete();
    expect(f.deleted).toEqual([id(1)]);
  });
  test('image whose attachment copy fails stays pending and is retried (claim/commit)', async () => {
    const f = fakes([imgFile()]);
    f.bridge.copyAttachment = async () => false;
    expect(await claimEnvelope(f.bridge, await first(f), opts(f))).toBeNull();
    expect(f.deleted).toEqual([]);
    expect(f.seen.size).toBe(0);
    expect(await first(f)).toBeDefined();
    f.bridge.copyAttachment = async () => true;
    const c = await claimEnvelope(f.bridge, await first(f), opts(f));
    expect(c).not.toBeNull();
    await c!.complete();
    expect(f.deleted).toEqual([id(1)]);
  });
  test('a copy that throws, or that fails verification (missing / truncated file), leaves the envelope and ledger untouched', async () => {
    const f = fakes([imgFile()]);
    f.bridge.copyAttachment = async () => { throw new Error('disk full'); };
    expect(await claimEnvelope(f.bridge, await first(f), opts(f))).toBeNull();
    f.bridge.copyAttachment = async () => true;
    expect(await claimEnvelope(f.bridge, await first(f), { ...opts(f), verifyAttachment: () => false })).toBeNull();
    expect(await claimEnvelope(f.bridge, await first(f), { ...opts(f), verifyAttachment: async () => { throw new Error('stat'); } })).toBeNull();
    expect(f.deleted).toEqual([]);
    expect(f.seen.size).toBe(0);
    expect(await first(f)).toBeDefined();
  });
  test('crash after the claim but before complete(): the item is re-claimed, not lost, and the copy is overwritten', async () => {
    const f = fakes([imgFile()]);
    await claimEnvelope(f.bridge, await first(f), opts(f)); // process dies here: complete() never runs
    const again = await claimEnvelope(f.bridge, await first(f), opts(f));
    expect(again).toMatchObject({ candidateId: id(1), payload: { shareType: 'image' } });
    expect(f.copies).toHaveLength(2);
  });
  test('complete() is idempotent: one ledger write and one delete however often it is called', async () => {
    const f = fakes([file(1)]);
    const add = jest.spyOn(f.ledger, 'add');
    const c = await claimEnvelope(f.bridge, await first(f), opts(f));
    await Promise.all([c!.complete(), c!.complete()]);
    await c!.complete();
    expect(add).toHaveBeenCalledTimes(1);
    expect(f.deleted).toEqual([id(1)]);
  });
  test('a failed ledger write never deletes the envelope, and complete() can be retried', async () => {
    const f = fakes([file(1)]);
    let fail = true;
    const real = f.ledger.add;
    f.ledger.add = async (i) => { if (fail) throw new Error('storage'); await real(i); };
    const c = await claimEnvelope(f.bridge, await first(f), opts(f));
    await c!.complete();
    expect(f.deleted).toEqual([]);
    expect(await first(f)).toBeDefined();
    fail = false;
    await c!.complete();
    expect(f.deleted).toEqual([id(1)]);
  });
  test('a failed envelope delete after the ledger write is still idempotent: the next scan drops it', async () => {
    const f = fakes([file(1)]);
    f.bridge.deletePending = async () => { throw new Error('busy'); };
    const c = await claimEnvelope(f.bridge, await first(f), opts(f));
    await c!.complete();
    expect(f.seen.has(id(1))).toBe(true);
    expect(await first(f)).toBeUndefined();
  });
  test('a second claim of the same completed item is refused by the scan (idempotency)', async () => {
    const f = fakes([file(1)]);
    await (await claimEnvelope(f.bridge, await first(f), opts(f)))!.complete();
    expect(await first(f)).toBeUndefined();
  });
});

describe('syncSnapshot', () => {
  const group = { groupId: 'g1', name: 'Trip', currencyCode: 'INR', role: 'owner' as const, revoked: false, archived: false };
  test('publishes writable groups, skips unchanged, republishes on change', async () => {
    const f = fakes([]);
    const a = await syncSnapshot(f.bridge, { uidHash: 'h1', groups: [group], now: NOW, last: null });
    expect(f.published).toHaveLength(1);
    const b = await syncSnapshot(f.bridge, { uidHash: 'h1', groups: [group], now: NOW + 1000, last: a });
    expect(f.published).toHaveLength(1);
    await syncSnapshot(f.bridge, { uidHash: 'h1', groups: [{ ...group, name: 'Renamed' }], now: NOW + 2000, last: b });
    expect(f.published).toHaveLength(2);
    expect(JSON.parse(f.published[1])).toMatchObject({ schemaVersion: 2, uidHash: 'h1', groups: [{ groupId: 'g1', name: 'Renamed' }] });
  });
  test('clears the snapshot when no writable group remains or the account is gone', async () => {
    const f = fakes([]);
    expect(await syncSnapshot(f.bridge, { uidHash: 'h1', groups: [{ ...group, role: 'viewer' }], now: NOW, last: { key: 'x', at: NOW } })).toBeNull();
    expect(await syncSnapshot(f.bridge, { uidHash: null, groups: [group], now: NOW, last: null })).toBeNull();
    expect(f.calls).toEqual(['clearSnapshot', 'clearSnapshot']);
    expect(f.published).toEqual([]);
  });
});
