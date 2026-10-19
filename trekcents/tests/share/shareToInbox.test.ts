// PR 02b: iOS owner binding, v2 envelopes, and the durable handoff envelope -> Inbox record -> ledger -> delete.
import { createHash } from 'node:crypto';
import { migrate } from '../../src/data/db';
import { createCaptureRepo, type CaptureRepo, type CreateInput, type CreateResult } from '../../src/data/captureDrafts';
import { importEnvelopeToInbox, scanInbox, claimEnvelope, type ImportLedger, type PendingFile, type ShareBridge } from '../../src/data/shareInbox';
import { candidateFromEnvelope, extraCandidatesFromEnvelope } from '../../src/features/inbox/draftCandidate';
import { ENVELOPE_MAX_TTL_MS, parseEnvelope, type PendingShareEnvelope } from '../../src/share/envelope';
import { BINDING_MAX_AGE_MS, bindingState, extensionMayStage, ownerHash, syncOwnerBinding } from '../../src/share/ownerBinding';
import { openTestDb, testDeps } from '../data/harness';
import { fakeCaptureFiles } from '../data/captureFiles';

const NOW = 5_000_000;
const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const v2 = (n: number, o: object = {}) => ({ schemaVersion: 2, candidateId: id(n), uidHash: HASH, sourceKind: 'TEXT', text: 'INR 1,850.00 spent at UBER using card ending 1234.', createdAt: NOW - 1000 * (100 - n), expiresAt: NOW + ENVELOPE_MAX_TTL_MS - 100_000, ...o });
const v1 = (n: number, o: object = {}) => ({ schemaVersion: 1, candidateId: id(n), uid: 'u1', targetGroupId: 'g1', sourceKind: 'TEXT', text: 'INR 500 at CAFE', createdAt: NOW - 1000, expiresAt: NOW + ENVELOPE_MAX_TTL_MS - 100_000, ...o });
const file = (n: number, e: object): PendingFile => ({ id: id(n), json: JSON.stringify(e) });
const imageV2 = (n: number, o: object = {}) => v2(n, { sourceKind: 'IMAGE', text: undefined, attachmentRelativePath: `${id(n)}.jpg`, ...o });

describe('owner binding validity (the rule ShareStore.swift enforces)', () => {
  const b = (o: object = {}) => ({ uidHash: HASH, boundAt: NOW - 1000, ...o });
  test('missing binding: the extension stages nothing', () => {
    expect(bindingState(null, NOW)).toBe('MISSING');
    expect(bindingState(undefined, NOW)).toBe('MISSING');
    expect(extensionMayStage(null, NOW)).toBe(false);
  });
  test('fresh binding stages; exactly 14 days is still fresh, one ms later is stale', () => {
    expect(extensionMayStage(b(), NOW)).toBe(true);
    expect(bindingState(b({ boundAt: NOW - BINDING_MAX_AGE_MS }), NOW)).toBe('VALID');
    expect(bindingState(b({ boundAt: NOW - BINDING_MAX_AGE_MS - 1 }), NOW)).toBe('STALE');
    expect(extensionMayStage(b({ boundAt: NOW - BINDING_MAX_AGE_MS - 1 }), NOW)).toBe(false);
  });
  test('malformed or future-dated bindings never stage', () => {
    for (const raw of [[], 'x', 5, b({ uidHash: 'u1' }), b({ uidHash: HASH.toUpperCase() }), b({ uidHash: undefined }), b({ boundAt: 'now' }), b({ boundAt: NOW + 3_600_000 }), b({ boundAt: NaN })]) {
      expect(extensionMayStage(raw, NOW)).toBe(false);
    }
  });
  test('concurrent first-launch callers share one salt, so they compute the same hash', async () => {
    const sha256Hex = async (t: string) => createHash('sha256').update(t).digest('hex');
    let saved: string | null = null;
    let n = 0;
    const random = (len: number) => new Uint8Array(len).fill(++n); // every fresh salt differs
    const store = { get: async () => saved, set: async (_k: string, v: string) => { saved = v; } };
    const hashes = await Promise.all([1, 2, 3].map(() => ownerHash('u1', { sha256Hex, random, store })));
    expect(new Set(hashes).size).toBe(1);
  });
  test('the hash depends on uid and the per-install salt, and is not the uid', async () => {
    const sha256Hex = async (t: string) => createHash('sha256').update(t).digest('hex');
    const saltA = (n: number) => new Uint8Array(n).fill(1);
    let saved: string | null = null;
    const store = { get: async () => saved, set: async (_k: string, v: string) => { saved = v; } };
    const h1 = await ownerHash('u1', { sha256Hex, random: saltA, store });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).not.toContain('u1');
    expect(await ownerHash('u1', { sha256Hex, random: () => new Uint8Array(16).fill(9), store })).toBe(h1); // salt is stable once stored
    expect(await ownerHash('u2', { sha256Hex, random: saltA, store })).not.toBe(h1);
    saved = null; // a new install gets a new salt
    expect(await ownerHash('u1', { sha256Hex, random: (n) => new Uint8Array(n).fill(2), store })).not.toBe(h1);
  });
  test('sign-in writes the binding, sign-out deletes it, a native failure never throws', async () => {
    const calls: string[] = [];
    const bridge = { writeOwnerBinding: async (h: string) => { calls.push(`write:${h}`); }, clearOwnerBinding: async () => { calls.push('clear'); } };
    await syncOwnerBinding(bridge, HASH);
    await syncOwnerBinding(bridge, null);
    expect(calls).toEqual([`write:${HASH}`, 'clear']);
    await expect(syncOwnerBinding({ writeOwnerBinding: async () => { throw new Error('x'); }, clearOwnerBinding: async () => { throw new Error('x'); } }, HASH)).resolves.toBeUndefined();
  });
});

describe('v2 envelope and scanInbox ownership', () => {
  test('a v2 envelope carries uidHash, no uid; targetGroupId is optional', () => {
    const ok = parseEnvelope(JSON.stringify(v2(1)), id(1), NOW);
    expect(ok.ok && ok.envelope).toMatchObject({ schemaVersion: 2, uidHash: HASH });
    expect(ok.ok && 'uid' in ok.envelope).toBe(false);
    for (const bad of [v2(1, { uid: 'u1' }), v2(1, { uidHash: undefined }), v2(1, { uidHash: 'u1' })]) {
      expect(parseEnvelope(JSON.stringify(bad), id(1), NOW)).toEqual({ ok: false, reason: 'INVALID' });
    }
    expect(parseEnvelope(JSON.stringify(v1(1, { uidHash: HASH })), id(1), NOW)).toEqual({ ok: false, reason: 'INVALID' });
  });

  function bridgeOf(pending: PendingFile[]) {
    const live = [...pending];
    const deleted: string[] = [];
    const bridge: ShareBridge = {
      publishSnapshot: async () => undefined, clearSnapshot: async () => undefined, clearAll: async () => undefined,
      listPending: async () => [...live], copyAttachment: async () => true,
      deletePending: async (i) => { deleted.push(i); const k = live.findIndex((f) => f.id === i); if (k >= 0) live.splice(k, 1); },
      writeOwnerBinding: async () => undefined, clearOwnerBinding: async () => undefined,
    };
    const seen = new Set<string>();
    const ledger: ImportLedger = { has: async (i) => seen.has(i), add: async (i) => { seen.add(i); } };
    return { bridge, live, deleted, seen, ledger };
  }

  test('uid mismatch: another account\'s v2 envelope is never returned and is left untouched for its TTL', async () => {
    const f = bridgeOf([file(1, v2(1, { uidHash: OTHER })), file(2, v2(2))]);
    const r = await scanInbox(f.bridge, { uid: 'u1', uidHash: HASH, now: NOW, ledger: f.ledger });
    expect(r.envelopes.map((e) => e.candidateId)).toEqual([id(2)]);
    expect(f.deleted).toEqual([]);
    expect(f.live).toHaveLength(2);
  });
  test('signed out (no hash): nothing v2 is returned or deleted', async () => {
    const f = bridgeOf([file(1, v2(1))]);
    expect((await scanInbox(f.bridge, { uid: null, uidHash: null, now: NOW, ledger: f.ledger })).envelopes).toEqual([]);
    expect(f.deleted).toEqual([]);
  });
  test('an expired v2 envelope is still removed by the 24h TTL', async () => {
    const f = bridgeOf([file(1, v2(1, { createdAt: NOW - 90_000_000, expiresAt: NOW - 3_600_000 }))]);
    expect((await scanInbox(f.bridge, { uid: 'u1', uidHash: HASH, now: NOW, ledger: f.ledger })).envelopes).toEqual([]);
    expect(f.deleted).toEqual([id(1)]);
  });

  test('upgrade: pending v1 envelopes stay readable, are not destroyed, and still claim for direct review; v1 is not Inbox-imported by scan', async () => {
    const f = bridgeOf([file(1, v1(1)), file(2, v2(2)), file(3, v1(3, { uid: 'someone-else' }))]);
    const r = await scanInbox(f.bridge, { uid: 'u1', uidHash: HASH, now: NOW, ledger: f.ledger });
    expect(r.envelopes.map((e) => [e.candidateId, e.schemaVersion])).toEqual([[id(2), 2], [id(1), 1]]);
    expect(f.deleted).toEqual([id(3)]); // the old rule for another account's v1 item is unchanged
    const legacy = r.envelopes.find((e) => e.schemaVersion === 1)!;
    const claimed = await claimEnvelope(f.bridge, legacy, { ledger: f.ledger, cacheFileUri: (i) => `file:///c/${i}.jpg`, writableGroupIds: ['g1'] });
    expect(claimed).toMatchObject({ candidateId: id(1), initialGroupId: 'g1', payload: { shareType: 'text' } });
    expect(f.live.map((x) => x.id)).toContain(id(1)); // still pending until the review ends
    // Without a hash (signed out) a v1 envelope for the signed-in uid is still readable.
    expect((await scanInbox(f.bridge, { uid: 'u1', now: NOW, ledger: f.ledger })).envelopes.map((e) => e.candidateId)).toEqual([id(1)]);
  });
});

describe('durable handoff: envelope -> copy+verify -> Inbox record -> ledger -> delete', () => {
  async function setup(pending: PendingFile[], writable = ['g1']) {
    const db = await openTestDb();
    await migrate(db);
    const deps = testDeps({ t: NOW });
    const files = fakeCaptureFiles({ now: NOW });
    const repo = createCaptureRepo(db, files, deps);
    const live = [...pending];
    const log: string[] = [];
    const cache = new Set<string>();
    const flags = { copy: true, verify: true, ledgerFails: false, deleteFails: false, createThrows: false };
    const bridge: ShareBridge = {
      publishSnapshot: async () => undefined, clearSnapshot: async () => undefined, clearAll: async () => undefined,
      listPending: async () => [...live],
      copyAttachment: async (i, dest) => { log.push('copy'); if (!flags.copy) return false; files.sources.set(dest, { bytes: 5000, digest: `digest-${i}` }); cache.add(dest); return true; },
      deletePending: async (i) => { log.push('delete'); if (flags.deleteFails) throw new Error('EBUSY'); const k = live.findIndex((f) => f.id === i); if (k >= 0) live.splice(k, 1); },
      writeOwnerBinding: async () => undefined, clearOwnerBinding: async () => undefined,
    };
    const seen = new Set<string>();
    const ledger: ImportLedger = { has: async (i) => seen.has(i), add: async (i) => { log.push('ledger'); if (flags.ledgerFails) throw new Error('disk'); seen.add(i); } };
    let hook: ((input: CreateInput) => CreateResult | null) | null = null;
    const captures = {
      create: async (input: CreateInput) => {
        if (flags.createThrows) throw new Error('db locked');
        const forced = hook?.(input);
        if (forced) return forced;
        log.push('create');
        return repo.create(input);
      },
    };
    const run = async (env: object) => {
      const parsed = parseEnvelope(JSON.stringify(env), (env as { candidateId: string }).candidateId, NOW);
      if (!parsed.ok) throw new Error('bad envelope');
      return importEnvelopeToInbox(bridge, parsed.envelope as PendingShareEnvelope, {
        ownerUid: 'u1', ledger, captures, writableGroupIds: writable,
        cacheFileUri: (i) => `file:///cache/share-import/${i}.jpg`,
        verifyAttachment: () => flags.verify,
        removeCache: (uri) => { cache.delete(uri); },
        candidateFor: (e) => candidateFromEnvelope(e, NOW),
        extraCandidatesFor: (e) => extraCandidatesFromEnvelope(e, NOW),
      });
    };
    const scan = () => scanInbox(bridge, { uid: 'u1', uidHash: HASH, now: NOW, ledger });
    return { repo: repo as CaptureRepo, files, live, log, flags, seen, run, scan, cache, forceCreate: (h: typeof hook) => { hook = h; } };
  }

  test('happy path: record committed first, then ledger, then envelope delete; cache copy removed; nothing becomes an expense', async () => {
    const s = await setup([file(1, imageV2(1, { targetGroupId: 'g1' }))]);
    const out = await s.run(imageV2(1, { targetGroupId: 'g1' }));
    expect(out).toMatchObject({ status: 'IMPORTED', captureId: id(1), duplicate: false });
    expect(s.log).toEqual(['copy', 'create', 'ledger', 'delete']);
    const drafts = await s.repo.list('u1');
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ captureId: id(1), source: 'SHARE_IMAGE', status: 'INBOX', suggestedGroupId: 'g1' });
    expect(s.live).toHaveLength(0);
    expect(s.cache.size).toBe(0);
  });

  test('a text with several transactions becomes one draft each (ids derived from the envelope id) and a replay adds none', async () => {
    const text = 'Starbucks\n-₹540.00\nOct 18, 2026\nShell Oil\n-₹4,210.00\nOct 17, 2026\nTarget\n-₹6,400.00\nOct 16, 2026';
    const s = await setup([file(1, v2(1, { text }))]);
    expect(await s.run(v2(1, { text }))).toMatchObject({ status: 'IMPORTED', captureId: id(1), duplicate: false });
    const drafts = await s.repo.list('u1');
    expect(drafts.map((d) => d.captureId).sort()).toEqual([id(1), `${id(1)}-1`, `${id(1)}-2`].sort());
    expect(drafts.map((d) => d.candidate?.amountText).sort()).toEqual(['4210.00', '540.00', '6400.00']);
    expect(await s.run(v2(1, { text }))).toMatchObject({ status: 'IMPORTED', duplicate: true });
    expect(await s.repo.list('u1')).toHaveLength(3);
  });

  test('crash/failure injection: copy fails -> envelope retryable, no record', async () => {
    const s = await setup([file(1, imageV2(1))]);
    s.flags.copy = false;
    expect(await s.run(imageV2(1))).toEqual({ status: 'RETRY', reason: 'COPY' });
    expect(s.live).toHaveLength(1);
    expect(await s.repo.list('u1')).toHaveLength(0);
    s.flags.copy = true; // next launch succeeds
    expect((await s.run(imageV2(1))).status).toBe('IMPORTED');
  });
  test('verify fails (truncated copy) -> retryable, no record, cache copy removed', async () => {
    const s = await setup([file(1, imageV2(1))]);
    s.flags.verify = false;
    expect(await s.run(imageV2(1))).toEqual({ status: 'RETRY', reason: 'COPY' });
    expect(s.live).toHaveLength(1);
    expect(await s.repo.list('u1')).toHaveLength(0);
    expect(s.cache.size).toBe(0);
  });
  test('the record write throws or the file store fails (disk full) -> retryable, nothing deleted, nothing recorded', async () => {
    const s = await setup([file(1, imageV2(1))]);
    s.flags.createThrows = true;
    expect(await s.run(imageV2(1))).toEqual({ status: 'RETRY', reason: 'ERROR' });
    s.flags.createThrows = false;
    s.files.failNext('DISK_FULL');
    expect(await s.run(imageV2(1))).toEqual({ status: 'RETRY', reason: 'DISK_FULL' });
    expect(s.live).toHaveLength(1);
    expect(s.log).not.toContain('delete');
    expect(s.log).not.toContain('ledger');
    expect(await s.repo.list('u1')).toHaveLength(0);
    expect(s.files.stored.size).toBe(0);
  });
  test('Inbox full (100 drafts) -> retryable, never evicts', async () => {
    const s = await setup([file(1, v2(1))]);
    s.forceCreate(() => ({ ok: false, reason: 'CAP_COUNT' }));
    expect(await s.run(v2(1))).toEqual({ status: 'RETRY', reason: 'CAP_COUNT' });
    expect(s.live).toHaveLength(1);
  });
  test('crash after the record commit but before the ledger: envelope stays; replay finds the same record, no duplicate', async () => {
    const s = await setup([file(1, imageV2(1))]);
    s.flags.ledgerFails = true;
    const first = await s.run(imageV2(1));
    expect(first).toMatchObject({ status: 'IMPORTED', duplicate: false });
    expect(s.live).toHaveLength(1); // not deleted: the ledger never recorded it
    expect(await s.repo.list('u1')).toHaveLength(1);
    s.flags.ledgerFails = false;
    const replay = await s.run(imageV2(1));
    expect(replay).toMatchObject({ status: 'IMPORTED', captureId: id(1), duplicate: true });
    expect(await s.repo.list('u1')).toHaveLength(1);
    expect(s.live).toHaveLength(0);
    expect(s.files.stored.size).toBe(1);
  });
  test('crash after the ledger but before the envelope delete: next scan drops it by ledger; still one record', async () => {
    const s = await setup([file(1, v2(1))]);
    s.flags.deleteFails = true;
    expect((await s.run(v2(1))).status).toBe('IMPORTED');
    expect(s.live).toHaveLength(1);
    expect(s.seen.has(id(1))).toBe(true);
    s.flags.deleteFails = false;
    const r = await s.scan();
    expect(r.envelopes).toEqual([]); // dropped as already imported
    expect(s.live).toHaveLength(0);
    expect(await s.repo.list('u1')).toHaveLength(1);
  });
  test('replay of a re-delivered envelope after the draft was added/discarded creates nothing (ledger) and a committed record is not recreated (id key)', async () => {
    const s = await setup([file(1, v2(1))]);
    await s.run(v2(1));
    const [draft] = await s.repo.list('u1');
    await s.repo.markCommitted('u1', draft.captureId, 'expense-1');
    s.live.push(file(1, v2(1))); // re-delivered
    expect((await s.scan()).envelopes).toEqual([]);
    expect(await s.repo.list('u1')).toHaveLength(0);
    // Even bypassing the ledger, the id key finds the committed record rather than inserting a second one.
    expect(await s.run(v2(1))).toMatchObject({ status: 'IMPORTED', duplicate: true });
    expect((await s.repo.get('u1', id(1)))?.committedExpenseId).toBe('expense-1');
  });
  test('an unusable file (corrupted/not an image) is rejected and removed instead of retried forever', async () => {
    const s = await setup([file(1, imageV2(1))]);
    s.files.failNext('INVALID');
    expect(await s.run(imageV2(1))).toEqual({ status: 'REJECTED' });
    expect(s.live).toHaveLength(0);
    expect(await s.repo.list('u1')).toHaveLength(0);
  });
  test('text: parsed into a candidate (text itself is not stored); unparseable text keeps its first words as the description', async () => {
    const s = await setup([]);
    await s.run(v2(1));
    await s.run(v2(2, { text: 'dinner with the team tonight' }));
    const drafts = await s.repo.list('u1');
    const byId = Object.fromEntries(drafts.map((d) => [d.captureId, d]));
    expect(byId[id(1)].candidate?.amountText).toBeTruthy();
    expect(byId[id(2)].candidate).toMatchObject({ description: 'dinner with the team tonight', requiresReview: true });
    expect(byId[id(1)].source).toBe('SHARE_TEXT');
  });
  test('a group is only a suggestion, and only when still writable', async () => {
    const s = await setup([], ['g1']);
    await s.run(v2(1, { targetGroupId: 'gone' }));
    await s.run(v2(2));
    await s.run(v2(3, { targetGroupId: 'g1' }));
    const by = Object.fromEntries((await s.repo.list('u1')).map((d) => [d.captureId, d.suggestedGroupId]));
    expect(by).toEqual({ [id(1)]: undefined, [id(2)]: undefined, [id(3)]: 'g1' });
  });
});
