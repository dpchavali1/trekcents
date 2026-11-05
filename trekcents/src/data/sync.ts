import { LOCAL_UID, SAMPLE_UID, isSample } from './sample';
// Foreground sync worker (ADR-001 §5, spec 6.2). Replays the signed-in
// user's outbox in localSequence order through an idempotent transport.
// It runs only while the app is active; nothing here promises background
// delivery. Queued rows simply wait in SQLite for the next launch (AT-040).
import { clearCategoryOverlay, upsertCategorySetting } from './categoryStore';
import { clearRecurringOverlay, upsertRecurring } from './recurringStore';
import type { CategoryDoc, CategoryOverrideDoc, ParticipantDoc, RecurringDoc } from '../domain/schema';
import { transition, type SyncFailure } from './outbox';
import {
  clearParticipantOverlay,
  rowStatus,
  reconcileApprovals,
  upsertServerExpense,
  upsertServerParticipant,
  writeStatus,
  type EntityType,
  type OpType,
  type OutboxRow,
} from './repo';
import type { SqlDb, SqlExecutor } from './sql';

export interface OutboundOp {
  clientOperationId: string;
  uid: string;
  groupId: string;
  entityType: EntityType;
  entityId: string;
  opType: OpType;
  payload: unknown;
  contentHash: string;
  expectedRevision: number;
}

export interface ServerVersion {
  revision: number;
  doc: unknown;
}

// The callable commands (T07) map their typed results onto this. A thrown
// error is treated as a transient failure. Contract: the server replays only
// committed results for a known operationId; conflicts and rejections are
// re-evaluated on retry, so "Try again" and a rebased retry can succeed.
export type SendResult = ({ kind: 'ok' } & ServerVersion) | { kind: 'failed'; failure: SyncFailure; server?: ServerVersion; requestId?: string };
export type Send = (op: OutboundOp) => Promise<SendResult>;

export interface SyncOptions {
  uid: string;
  send: Send;
  now: () => number;
  random: () => number;
}

export interface PassResult {
  synced: number;
  failed: number;
  waiting: number;
  // Of `failed`, the sends that could not reach the server (the pass stops sending after the first).
  offline: number;
  // Changes that were rejected earlier and wait for the user (NEEDS_ATTENTION); not retried, so not `failed`.
  stuck: number;
}

// Call once at launch: a send that was in flight when the app died may or may
// not have reached the server, so it goes back to the queue. Replaying it is
// safe because the server dedupes on clientOperationId.
export async function recoverInterrupted(db: SqlDb, now: number): Promise<number> {
  let n = 0;
  await db.withExclusiveTransactionAsync(async (txn) => {
    const rows = await txn.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE state = 'SYNCING'`, []);
    for (const r of rows) await writeStatus(txn, r.local_sequence, transition(rowStatus(r), { type: 'RECOVER' }), now);
    n = rows.length;
  });
  return n;
}

const entityKey = (r: OutboxRow) => `${r.group_id}\u0000${r.entity_type}\u0000${r.entity_id}`;

export async function syncPass(db: SqlDb, opts: SyncOptions, active = () => true): Promise<PassResult> {
  const { uid } = opts;
  if (uid === SAMPLE_UID || uid === LOCAL_UID) return { synced: 0, failed: 0, waiting: 0, offline: 0, stuck: 0 };
  await db.withExclusiveTransactionAsync(async (txn) => {
    const fresh = await txn.getAllAsync<OutboxRow>(`SELECT * FROM sync_outbox WHERE uid = ? AND state = 'LOCAL_SAVED'`, [uid]);
    const now = opts.now();
    for (const r of fresh) await writeStatus(txn, r.local_sequence, transition(rowStatus(r), { type: 'READY' }), now);
  });

  const rows = await db.getAllAsync<OutboxRow>(
    `SELECT * FROM sync_outbox WHERE uid = ? AND state != 'SYNCED' ORDER BY local_sequence`,
    [uid],
  );
  const result: PassResult = { synced: 0, failed: 0, waiting: 0, offline: 0, stuck: 0 };
  // Dependencies (spec 6.2): later changes to the same entity wait for earlier
  // ones, and later expenses/overrides wait for queued membership/category changes.
  const blockedEntities = new Set<string>();
  const blockedGroups = new Set<string>();
  let offline = false;

  for (const snapshot of rows) {
    if (!active()) break;
    if (isSample(snapshot.group_id)) continue; // the sample group never syncs, so it is not waiting either
    // Re-read: an ACK earlier in this pass may have chained expected_revision.
    const row = await db.getFirstAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE local_sequence = ?', [snapshot.local_sequence]);
    if (!active()) break;
    if (!row) continue;
    const key = entityKey(row);
    const blocked = blockedEntities.has(key) || (row.entity_type !== 'participant' && blockedGroups.has(row.group_id));
    const due = row.state === 'PENDING_UPLOAD' && row.next_attempt_at <= opts.now();
    if (!blocked && due && !offline && row.expected_revision !== null) {
      const outcome = await sendOne(db, row, opts);
      if (outcome === 'skipped') continue;
      if (outcome === 'synced') {
        result.synced++;
        continue;
      }
      result.failed++;
      offline = outcome === 'offline';
      if (offline) result.offline++;
    } else if (row.state === 'NEEDS_ATTENTION') {
      result.stuck++;
    } else {
      result.waiting++;
    }
    blockedEntities.add(key);
    // Nothing else refers to an expense or a recurring template, so neither holds up the group.
    if (row.entity_type !== 'expense' && row.entity_type !== 'recurring') blockedGroups.add(row.group_id);
  }
  return result;
}

async function sendOne(db: SqlDb, row: OutboxRow, opts: SyncOptions): Promise<'synced' | 'failed' | 'offline' | 'skipped'> {
  const sending = transition(rowStatus(row), { type: 'SEND' });
  let claimed = false;
  await db.withExclusiveTransactionAsync(async (txn) => {
    const current = await txn.getFirstAsync<OutboxRow>('SELECT * FROM sync_outbox WHERE local_sequence = ?', [row.local_sequence]);
    if (!current || current.state !== 'PENDING_UPLOAD') return;
    await writeStatus(txn, row.local_sequence, sending, opts.now());
    claimed = true;
  });
  if (!claimed) return 'skipped';

  let res: SendResult;
  try {
    res = await opts.send({
      clientOperationId: row.client_operation_id,
      uid: row.uid,
      groupId: row.group_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      opType: row.op_type,
      payload: JSON.parse(row.payload_json),
      contentHash: row.content_hash,
      expectedRevision: row.expected_revision!,
    });
  } catch (e) {
    res = { kind: 'failed', failure: { kind: 'transient', message: e instanceof Error ? e.message : String(e) } };
  }

  await db.withExclusiveTransactionAsync(async (txn) => {
    if (!await txn.getFirstAsync('SELECT 1 FROM sync_outbox WHERE local_sequence = ?', [row.local_sequence])) return;
    const now = opts.now();
    if (res.kind === 'ok') {
      await writeStatus(txn, row.local_sequence, transition(sending, { type: 'ACK' }), now);
      await applyServerVersion(txn, row, res);
      await chainNext(txn, row, res.revision);
      await clearOverlayIfSettled(txn, row);
    } else {
      const next = transition(sending, { type: 'FAIL', failure: res.failure, now, random: opts.random() });
      await writeStatus(txn, row.local_sequence, next, now);
      if (res.requestId) {
        await txn.runAsync('UPDATE sync_outbox SET approval_request_id = ? WHERE local_sequence = ?', [res.requestId, row.local_sequence]);
        await reconcileApprovals(txn, row.group_id, now, row.entity_type, row.entity_id);
      }
      // Keep the user's version as the overlay; record the server's so the
      // conflict sheet can show both (spec 6.3).
      if (res.server) await applyServerVersion(txn, row, res.server);
    }
  });
  if (res.kind === 'ok') return 'synced';
  return res.failure.kind === 'offline' ? 'offline' : 'failed';
}

async function applyServerVersion(txn: SqlExecutor, row: OutboxRow, v: ServerVersion) {
  if (row.entity_type === 'expense') await upsertServerExpense(txn, row.group_id, row.entity_id, v.revision, v.doc);
  else if (row.entity_type === 'category' || row.entity_type === 'categoryOverride') await upsertCategorySetting(txn, row.group_id, row.entity_type, v.doc as CategoryDoc | CategoryOverrideDoc);
  else if (row.entity_type === 'recurring') await upsertRecurring(txn, row.group_id, v.doc as RecurringDoc);
  else await upsertServerParticipant(txn, row.group_id, v.revision, v.doc as ParticipantDoc);
}

// The next queued change to this entity was made on top of this one.
async function chainNext(txn: SqlExecutor, row: OutboxRow, revision: number) {
  await txn.runAsync(
    `UPDATE sync_outbox SET expected_revision = ? WHERE local_sequence = (
       SELECT MIN(local_sequence) FROM sync_outbox WHERE group_id = ? AND entity_type = ? AND entity_id = ? AND uid = ?
         AND local_sequence > ? AND state != 'SYNCED'
     ) AND expected_revision IS NULL`,
    [revision, row.group_id, row.entity_type, row.entity_id, row.uid, row.local_sequence],
  );
}

async function clearOverlayIfSettled(txn: SqlExecutor, row: OutboxRow) {
  if (row.entity_type === 'category' || row.entity_type === 'categoryOverride') return clearCategoryOverlay(txn, row.uid, row.group_id, row.entity_type, row.entity_id);
  if (row.entity_type === 'recurring') return clearRecurringOverlay(txn, row.uid, row.group_id, row.entity_id);
  if (row.entity_type === 'participant') return clearParticipantOverlay(txn, row.group_id, row.entity_id);
  await txn.runAsync(
    `UPDATE expenses SET local_json = NULL, local_deleted = 0, local_uid = NULL
     WHERE group_id = ? AND expense_id = ? AND NOT EXISTS (
       SELECT 1 FROM sync_outbox WHERE group_id = ? AND entity_type = 'expense' AND entity_id = ? AND state != 'SYNCED'
     )`,
    [row.group_id, row.entity_id, row.group_id, row.entity_id],
  );
}

// Single-flight wrapper: triggers (launch, foreground, reconnect, new save)
// coalesce into at most one running pass plus one queued rerun.
export function createSyncWorker(db: SqlDb, opts: SyncOptions, active = () => true) {
  let running: Promise<PassResult> | null = null;
  let rerun = false;
  async function loop(): Promise<PassResult> {
    let last: PassResult;
    do {
      rerun = false;
      last = active() ? await syncPass(db, opts, active) : { synced: 0, failed: 0, waiting: 0, offline: 0, stuck: 0 };
    } while (rerun && active());
    return last;
  }
  return {
    settled(): Promise<unknown> { return running ?? Promise.resolve(); },
    trigger(): Promise<PassResult> {
      if (running) {
        rerun = true;
        return running;
      }
      running = loop().finally(() => {
        running = null;
      });
      return running;
    },
  };
}
