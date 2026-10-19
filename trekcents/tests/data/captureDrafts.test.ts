import { DB_VERSION, migrate } from '../../src/data/db';
import {
  CAPTURE_MAX_BYTES, CAPTURE_MAX_DRAFTS, CAPTURE_RETENTION_MS, CAPTURE_WARN_AFTER_MS,
  captureCommitted, captureDaysLeft, captureExpired, captureExpiresSoon, createCaptureRepo,
} from '../../src/data/captureDrafts';
import { wipeAllData } from '../../src/data/wipe';
import { openTestDb, testDeps } from './harness';
import { fakeCaptureFiles } from './captureFiles';

const DAY = 24 * 60 * 60 * 1000;

async function setup() {
  const db = await openTestDb();
  await migrate(db);
  const deps = testDeps({ t: 5_000_000 });
  const files = fakeCaptureFiles({ now: deps.clock.t });
  const repo = createCaptureRepo(db, files, deps);
  const src = (name: string, bytes = 1000) => {
    files.sources.set(`content://share/${name}`, { bytes, digest: `digest-${name}` });
    return `content://share/${name}`;
  };
  return { db, deps, files, repo, src };
}

const image = (ownerUid: string, sourceUri: string) => ({ ownerUid, source: 'SHARE_IMAGE' as const, sourceUri });

describe('capture_drafts migration', () => {
  test('is additive: a v9 database keeps its data and gains the table', async () => {
    const db = await openTestDb();
    // Bring a database to the previous schema version, put data in it, then upgrade.
    expect(DB_VERSION).toBeGreaterThanOrEqual(10);
    await migrate(db);
    await db.runAsync(`INSERT INTO profile (key, value) VALUES ('account', 'u1')`, []);
    await db.execAsync('DROP TABLE capture_drafts; ALTER TABLE memberships DROP COLUMN pinned_at; PRAGMA user_version = 9');
    expect(await migrate(db)).toBe(DB_VERSION);
    expect((await db.getFirstAsync<{ value: string }>(`SELECT value FROM profile WHERE key = 'account'`, []))?.value).toBe('u1');
    expect(await db.getAllAsync('SELECT * FROM capture_drafts', [])).toEqual([]);
  });

  test('rollback = stop reading the table: nothing else references it', async () => {
    const { db } = await setup();
    const refs = await db.getAllAsync<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE sql LIKE '%capture_drafts%' AND name NOT LIKE 'capture_drafts%'`, []);
    expect(refs).toEqual([]);
  });

  test('wiping trip data (sign-out, account switch) clears every draft row', async () => {
    const { db, repo, src } = await setup();
    await repo.create(image('u1', src('a')));
    await wipeAllData(db);
    expect(await db.getAllAsync('SELECT * FROM capture_drafts', [])).toEqual([]);
  });
});

describe('create / list / get / discard', () => {
  test('stores the file first, then lists the draft as INBOX with its details', async () => {
    const { repo, files, src } = await setup();
    const r = await repo.create({ ...image('u1', src('a')), candidate: { amountText: '12.50', currencyCode: 'USD', merchant: 'Cafe' }, suggestedGroupId: 'g1' });
    if (!r.ok) throw new Error('create failed');
    expect(r.duplicate).toBe(false);
    expect(r.draft).toMatchObject({ ownerUid: 'u1', status: 'INBOX', source: 'SHARE_IMAGE', suggestedGroupId: 'g1', candidate: { amountText: '12.50', merchant: 'Cafe' } });
    expect(files.stored.has(r.draft.imageRef!)).toBe(true);
    expect((await repo.list('u1')).map((d) => d.captureId)).toEqual([r.draft.captureId]);
    expect((await repo.get('u1', r.draft.captureId))?.captureId).toBe(r.draft.captureId);
  });

  test('a text capture needs no file', async () => {
    const { repo, files } = await setup();
    const r = await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '9', description: 'Taxi' }, dedupeKey: 'hash-1' });
    expect(r.ok).toBe(true);
    expect(files.stored.size).toBe(0);
  });

  test('refuses an empty capture and a missing owner', async () => {
    const { repo } = await setup();
    expect(await repo.create({ ownerUid: 'u1', source: 'SHARE_IMAGE' })).toEqual({ ok: false, reason: 'INVALID' });
    expect(await repo.create({ ownerUid: '', source: 'SHARE_TEXT', candidate: {} })).toEqual({ ok: false, reason: 'INVALID' });
  });

  test('lists newest first', async () => {
    const { repo, deps, src } = await setup();
    const a = await repo.create(image('u1', src('a')));
    deps.clock.t += 1000;
    const b = await repo.create(image('u1', src('b')));
    if (!a.ok || !b.ok) throw new Error('create failed');
    expect((await repo.list('u1')).map((d) => d.captureId)).toEqual([b.draft.captureId, a.draft.captureId]);
  });

  test('discard deletes the row and the file at once', async () => {
    const { repo, files, db, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    expect(await repo.discard('u1', r.draft.captureId)).toBe(true);
    expect(files.stored.size).toBe(0);
    expect(await db.getAllAsync('SELECT * FROM capture_drafts', [])).toEqual([]);
    expect(await repo.discard('u1', r.draft.captureId)).toBe(false);
  });

  test('discard still removes the row when the file cannot be deleted; the sweep finishes the job', async () => {
    const { repo, files, deps, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    files.failRemove = true;
    expect(await repo.discard('u1', r.draft.captureId)).toBe(true);
    expect(await repo.list('u1')).toEqual([]);
    files.failRemove = false;
    expect((await repo.purgeOrphans()).files).toBe(0); // still inside the grace period
    deps.clock.t += 20 * 60 * 1000;
    expect((await repo.purgeOrphans()).files).toBe(1);
    expect(files.stored.size).toBe(0);
  });

  test('a corrupt candidate reads as "Needs details", not a crash', async () => {
    const { repo, db } = await setup();
    const r = await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: { amountText: '1' }, dedupeKey: 'k' });
    if (!r.ok) throw new Error('create failed');
    await db.runAsync(`UPDATE capture_drafts SET candidate_json = '{not json' WHERE capture_id = ?`, [r.draft.captureId]);
    expect((await repo.get('u1', r.draft.captureId))?.candidate).toBeUndefined();
  });

  test('a row from a newer schema is skipped, not shown or deleted', async () => {
    const { repo, db, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    await db.runAsync('UPDATE capture_drafts SET schema_version = 2', []);
    expect(await repo.list('u1')).toEqual([]);
    expect((await db.getAllAsync('SELECT * FROM capture_drafts', [])).length).toBe(1);
  });
});

describe('replay of the same share', () => {
  test('the same bytes shared twice give one draft and no extra file', async () => {
    const { repo, files, src } = await setup();
    const uri = src('a');
    files.sources.set('content://share/a-again', { bytes: 1000, digest: 'digest-a' });
    const first = await repo.create(image('u1', uri));
    const second = await repo.create(image('u1', 'content://share/a-again'));
    if (!first.ok || !second.ok) throw new Error('create failed');
    expect(second.duplicate).toBe(true);
    expect(second.draft.captureId).toBe(first.draft.captureId);
    expect(files.stored.size).toBe(1);
    expect(await repo.list('u1')).toHaveLength(1);
  });

  test('rapid concurrent shares of the same item still give one draft', async () => {
    const { repo, files, src } = await setup();
    const uri = src('a');
    files.sources.set('content://share/a2', { bytes: 1000, digest: 'digest-a' });
    const results = await Promise.all([repo.create(image('u1', uri)), repo.create(image('u1', 'content://share/a2')), repo.create(image('u1', uri))]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await repo.list('u1')).toHaveLength(1);
    expect(files.stored.size).toBe(1);
  });

  test('text replay is caught by its key; after discard the same text can be saved again', async () => {
    const { repo } = await setup();
    const input = { ownerUid: 'u1', source: 'SHARE_TEXT' as const, candidate: { amountText: '5' }, dedupeKey: 'h' };
    const a = await repo.create(input);
    const b = await repo.create(input);
    if (!a.ok || !b.ok) throw new Error('create failed');
    expect(b.duplicate).toBe(true);
    await repo.discard('u1', a.draft.captureId);
    const c = await repo.create(input);
    expect(c.ok && !c.duplicate).toBe(true);
  });

  test('another account sharing the same bytes gets its own draft', async () => {
    const { repo, src } = await setup();
    const uri = src('a');
    const a = await repo.create(image('u1', uri));
    const b = await repo.create(image('u2', uri));
    expect(a.ok && b.ok && a.draft.captureId !== b.draft.captureId).toBe(true);
  });
});

describe('owner isolation', () => {
  test('one account never lists, reads, reviews, commits or discards another account\'s draft', async () => {
    const { repo, files, src } = await setup();
    const mine = await repo.create(image('u1', src('a')));
    if (!mine.ok) throw new Error('create failed');
    const id = mine.draft.captureId;
    expect(await repo.list('u2')).toEqual([]);
    expect(await repo.count('u2')).toBe(0);
    expect(await repo.get('u2', id)).toBeNull();
    await repo.markReviewing('u2', id);
    expect(await repo.recordExpense('u2', id, 'e1')).toBeNull();
    expect(await repo.markCommitted('u2', id, 'e1')).toBe(false);
    expect(await repo.discard('u2', id)).toBe(false);
    expect(await repo.get('u1', id)).toMatchObject({ status: 'INBOX', committedExpenseId: undefined });
    expect(files.stored.size).toBe(1);
  });

  test('the cap is per account', async () => {
    const { repo, db } = await setup();
    for (let i = 0; i < CAPTURE_MAX_DRAFTS; i++) await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: `k${i}` });
    expect(await db.getFirstAsync('SELECT 1 FROM capture_drafts WHERE owner_uid = ?', ['u2'])).toBeNull();
    expect((await repo.create({ ownerUid: 'u2', source: 'SHARE_TEXT', candidate: {}, dedupeKey: 'x' })).ok).toBe(true);
  });
});

describe('retention', () => {
  test('purgeExpired removes drafts at 30 days with their files, and nothing younger', async () => {
    const { repo, deps, files, src } = await setup();
    const old = await repo.create(image('u1', src('old')));
    deps.clock.t += 20 * DAY;
    const young = await repo.create(image('u1', src('young')));
    deps.clock.t += 10 * DAY; // old is now exactly 30 days
    if (!old.ok || !young.ok) throw new Error('create failed');
    expect(await repo.list('u1')).toHaveLength(1); // hidden even before the sweep
    expect(await repo.purgeExpired()).toBe(1);
    expect(await repo.get('u1', old.draft.captureId)).toBeNull();
    expect(files.stored.has(old.draft.imageRef!)).toBe(false);
    expect(files.stored.has(young.draft.imageRef!)).toBe(true);
  });

  test('the warning starts on day 25 and counts the days left', async () => {
    const d = { createdAt: 0 };
    expect(captureExpiresSoon(d, CAPTURE_WARN_AFTER_MS - 1)).toBe(false);
    expect(captureExpiresSoon(d, CAPTURE_WARN_AFTER_MS)).toBe(true);
    expect(captureDaysLeft(d, CAPTURE_WARN_AFTER_MS)).toBe(5);
    expect(captureExpired(d, CAPTURE_RETENTION_MS)).toBe(true);
    expect(captureExpiresSoon(d, CAPTURE_RETENTION_MS)).toBe(false);
  });
});

describe('cap: block, never evict', () => {
  test('the 101st draft is refused and nothing is deleted', async () => {
    const { repo } = await setup();
    const first = await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: 'k0' });
    for (let i = 1; i < CAPTURE_MAX_DRAFTS; i++) await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: `k${i}` });
    expect(await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: 'one-more' })).toEqual({ ok: false, reason: 'CAP_COUNT' });
    expect(await repo.count('u1')).toBe(CAPTURE_MAX_DRAFTS);
    if (!first.ok) throw new Error('create failed');
    expect(await repo.get('u1', first.draft.captureId)).not.toBeNull();
  });
  test('an extension share may pass the limit by a small margin so it does not expire unseen, then is refused', async () => {
    const { repo } = await setup();
    for (let i = 0; i < CAPTURE_MAX_DRAFTS; i++) await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: `k${i}` });
    for (let i = 0; i < 10; i++) expect((await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: `x${i}`, allowOverflow: true })).ok).toBe(true);
    expect(await repo.create({ ownerUid: 'u1', source: 'SHARE_TEXT', candidate: {}, dedupeKey: 'x10', allowOverflow: true })).toEqual({ ok: false, reason: 'CAP_COUNT' });
    expect(await repo.create({ ownerUid: 'u1', source: 'PASTE', candidate: {}, dedupeKey: 'p' })).toEqual({ ok: false, reason: 'CAP_COUNT' }); // in-app saves keep the strict limit
  });

  test('the byte cap refuses the save and removes the file it just wrote', async () => {
    const { repo, files, src } = await setup();
    expect((await repo.create(image('u1', src('big', CAPTURE_MAX_BYTES - 10)))).ok).toBe(true);
    expect(await repo.create(image('u1', src('more', 100)))).toEqual({ ok: false, reason: 'CAP_BYTES' });
    expect(files.stored.size).toBe(1);
  });

  test('discarding frees room', async () => {
    const { repo, src } = await setup();
    const big = await repo.create(image('u1', src('big', CAPTURE_MAX_BYTES - 10)));
    if (!big.ok) throw new Error('create failed');
    await repo.discard('u1', big.draft.captureId);
    expect((await repo.create(image('u1', src('more', 100)))).ok).toBe(true);
  });

  test('a committed capture no longer counts against the cap', async () => {
    const { repo, src } = await setup();
    const big = await repo.create(image('u1', src('big', CAPTURE_MAX_BYTES - 10)));
    if (!big.ok) throw new Error('create failed');
    await repo.markCommitted('u1', big.draft.captureId, 'e1');
    expect((await repo.create(image('u1', src('more', 100)))).ok).toBe(true);
  });
});

describe('disk-full and corrupt files', () => {
  test.each([
    ['DISK_FULL', 'DISK_FULL'],
    ['TOO_LARGE', 'TOO_LARGE'],
    ['INVALID', 'BAD_FILE'],
    ['ERROR', 'ERROR'],
  ] as const)('a %s copy fails with %s and leaves no row or file', async (code, reason) => {
    const { repo, files, db, src } = await setup();
    files.failNext(code);
    expect(await repo.create(image('u1', src('a')))).toEqual({ ok: false, reason });
    expect(files.stored.size).toBe(0);
    expect(await db.getAllAsync('SELECT * FROM capture_drafts', [])).toEqual([]);
  });

  test('a source that cannot be read at all fails cleanly', async () => {
    const { repo } = await setup();
    expect(await repo.create(image('u1', 'content://gone'))).toEqual({ ok: false, reason: 'ERROR' });
  });

  test('if the row insert fails the file is removed (file first, row second)', async () => {
    const { repo, files, db, src } = await setup();
    await db.execAsync('DROP TABLE capture_drafts');
    const uri = src('a');
    // The cap query fails first on a missing table, so recreate a table that rejects the insert instead.
    await db.execAsync(`CREATE TABLE capture_drafts (capture_id TEXT PRIMARY KEY, owner_uid TEXT, status TEXT, created_at INTEGER, byte_size INTEGER, image_ref TEXT)`);
    const r = await repo.create(image('u1', uri));
    expect(r).toEqual({ ok: false, reason: 'ERROR' });
    expect(files.stored.size).toBe(0);
  });

  test('a draft whose file vanished keeps its details and falls back to manual entry', async () => {
    const { repo, files, src } = await setup();
    const r = await repo.create({ ...image('u1', src('a')), candidate: { amountText: '3' } });
    if (!r.ok) throw new Error('create failed');
    files.stored.clear();
    expect(await repo.imageUri(r.draft)).toBeNull();
    expect(await repo.purgeOrphans()).toEqual({ files: 0, rows: 1 });
    expect(await repo.get('u1', r.draft.captureId)).toMatchObject({ imageRef: undefined, candidate: { amountText: '3' } });
  });
});

describe('orphan recovery', () => {
  test('a file with no row is removed once past the grace period; a fresh one is left alone', async () => {
    const { repo, files, deps, src } = await setup();
    const kept = await repo.create(image('u1', src('kept')));
    if (!kept.ok) throw new Error('create failed');
    files.stored.set('orphan-old.jpg', { bytes: 5, modifiedAt: deps.clock.t - 60 * 60 * 1000 });
    files.stored.set('orphan-new.jpg', { bytes: 5, modifiedAt: deps.clock.t - 1000 });
    expect(await repo.purgeOrphans()).toEqual({ files: 1, rows: 0 });
    expect([...files.stored.keys()].sort()).toEqual([kept.draft.imageRef, 'orphan-new.jpg'].sort());
  });

  test('with no grace (after the rows were wiped) every file goes', async () => {
    const { repo, files, db, src } = await setup();
    await repo.create(image('u1', src('a')));
    await wipeAllData(db);
    expect((await repo.purgeOrphans(0)).files).toBe(1);
    expect(files.stored.size).toBe(0);
  });

  test('a crash after the file was written but before the row leaves a recoverable orphan, and no ghost draft', async () => {
    const { repo, files, deps } = await setup();
    files.stored.set('crashed.jpg', { bytes: 9, modifiedAt: deps.clock.t - 60 * 60 * 1000 });
    expect(await repo.list('u1')).toEqual([]);
    await repo.purgeOrphans();
    expect(files.stored.size).toBe(0);
  });

  test('an unlistable store does not break startup', async () => {
    const { repo, files } = await setup();
    files.list = async () => { throw new Error('EIO'); };
    await expect(repo.purgeOrphans()).resolves.toEqual({ files: 0, rows: 0 });
  });
});

describe('REVIEWING is recoverable, and a commit happens once', () => {
  test('a draft left REVIEWING by a killed app still lists and opens', async () => {
    const { repo, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    await repo.markReviewing('u1', r.draft.captureId);
    expect((await repo.list('u1'))[0].status).toBe('REVIEWING');
    await repo.markReviewing('u1', r.draft.captureId); // reopen: no error, no lock
    expect(captureCommitted((await repo.get('u1', r.draft.captureId))!)).toBe(false);
  });

  test('commit maps captureId to expenseId, then marks COMMITTED and deletes the image', async () => {
    const { repo, files, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    expect(await repo.markCommitted('u1', r.draft.captureId, 'exp-1')).toBe(true);
    expect(await repo.get('u1', r.draft.captureId)).toMatchObject({ status: 'COMMITTED', committedExpenseId: 'exp-1', imageRef: undefined });
    expect(files.stored.size).toBe(0);
    expect(await repo.list('u1')).toEqual([]);
  });

  test('app killed between the mapping and COMMITTED: reopening sees the mapping and does not offer a second Add', async () => {
    const { repo, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    await repo.recordExpense('u1', r.draft.captureId, 'exp-1'); // ...killed here
    const reopened = (await repo.get('u1', r.draft.captureId))!;
    expect(reopened.status).not.toBe('COMMITTED');
    expect(captureCommitted(reopened)).toBe(true);
    // The recovery path finishes the second step.
    expect(await repo.markCommitted('u1', reopened.captureId, reopened.committedExpenseId!)).toBe(true);
    expect((await repo.get('u1', r.draft.captureId))?.status).toBe('COMMITTED');
  });

  test('double commit: the first expenseId wins and a second attempt cannot repoint the capture', async () => {
    const { repo, src } = await setup();
    const r = await repo.create(image('u1', src('a')));
    if (!r.ok) throw new Error('create failed');
    expect(await repo.recordExpense('u1', r.draft.captureId, 'exp-1')).toBe('exp-1');
    expect(await repo.recordExpense('u1', r.draft.captureId, 'exp-2')).toBe('exp-1');
    await repo.markCommitted('u1', r.draft.captureId, 'exp-2');
    await repo.markCommitted('u1', r.draft.captureId, 'exp-2');
    expect((await repo.get('u1', r.draft.captureId))?.committedExpenseId).toBe('exp-1');
  });

  test('a replayed share after commit is a new capture (the old one is history, not a lock)', async () => {
    const { repo, src } = await setup();
    const uri = src('a');
    const r = await repo.create(image('u1', uri));
    if (!r.ok) throw new Error('create failed');
    await repo.markCommitted('u1', r.draft.captureId, 'exp-1');
    const again = await repo.create(image('u1', uri));
    expect(again.ok && !again.duplicate && again.draft.captureId !== r.draft.captureId).toBe(true);
  });
});
