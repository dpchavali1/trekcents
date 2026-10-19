// Main-app side of the iOS Share Extension hand-off (spec 15 "Main app import", 16). The native
// bridge is injected so the whole policy (reject unknown schema, purge expired, wrong account,
// idempotency by envelope id, delete after claim) is unit-tested without a device.
import { ENVELOPE_SCHEMA_V1, MAX_PENDING_ENVELOPES, buildSnapshot, envelopeToPayload, parseEnvelope, shouldRepublish, snapshotKey, type PendingShareEnvelope, type ShareGroupSnapshot, type SnapshotSourceGroup } from '../share/envelope';
import type { CaptureCandidate, CreateInput, CreateResult } from './captureDrafts';

export interface PendingFile { id: string; json: string }

export interface ShareBridge {
  publishSnapshot(json: string): Promise<void>;
  clearSnapshot(): Promise<void>;
  // Snapshot and every pending envelope/attachment (reset, account switch, sign-out).
  clearAll(): Promise<void>;
  listPending(): Promise<PendingFile[]>;
  // Copies the envelope's image into `destFileUri` (app cache). False when it is missing.
  copyAttachment(id: string, destFileUri: string): Promise<boolean>;
  deletePending(id: string): Promise<void>;
  // Owner binding (PR 02b): the app tells the extension which account this phone is signed in as, by hash only.
  writeOwnerBinding(uidHash: string): Promise<void>;
  clearOwnerBinding(): Promise<void>;
}

export interface ImportLedger {
  has(id: string): Promise<boolean>;
  add(id: string): Promise<void>;
}

export type ScanOutcome = { envelopes: PendingShareEnvelope[]; purged: number };

// Safely enumerate, reject, purge. Items that are valid, unexpired, for this account and not
// already imported remain on disk (oldest first) until the user opens one.
//
// Ownership: a v2 envelope belongs to `uidHash`; a v2 envelope for anyone else (or while signed out) is left
// untouched, never returned and never displayed, and its 24h TTL removes it. A legacy v1 envelope (staged before
// PR 02b, names the raw uid) keeps its old rule: another account's item is deleted.
export async function scanInbox(bridge: ShareBridge, opts: { uid: string | null; uidHash?: string | null; now: number; ledger: ImportLedger }): Promise<ScanOutcome> {
  let files: PendingFile[];
  try {
    files = await bridge.listPending();
  } catch {
    return { envelopes: [], purged: 0 };
  }
  const keep: PendingShareEnvelope[] = [];
  let purged = 0;
  const drop = async (id: string) => {
    purged += 1;
    await bridge.deletePending(id).catch(() => undefined);
  };
  for (const file of files) {
    const check = parseEnvelope(file.json, file.id, opts.now);
    if (!check.ok) {
      await drop(file.id); // unknown schema, tampered, expired or oversized: fail closed
      continue;
    }
    const env = check.envelope;
    if (env.schemaVersion === ENVELOPE_SCHEMA_V1) {
      if (opts.uid === null || env.uid !== opts.uid) {
        await drop(env.candidateId); // another account's item is never revealed
        continue;
      }
    } else if (!opts.uidHash || env.uidHash !== opts.uidHash) {
      continue; // someone else's (or no one's): leave it for the TTL, never display it
    }
    if (await opts.ledger.has(env.candidateId)) {
      await drop(env.candidateId); // idempotent: this id was already imported
    } else {
      keep.push(env);
    }
  }
  keep.sort((a, b) => a.createdAt - b.createdAt);
  // Anything beyond the cap is dropped rather than queued without bound.
  for (const extra of keep.splice(MAX_PENDING_ENVELOPES)) await drop(extra.candidateId);
  return { envelopes: keep, purged };
}

export type ImportOutcome =
  | { status: 'IMPORTED'; captureId: string; duplicate: boolean }
  // Left on disk to try again (copy failed, Inbox full, disk full, storage error). Nothing was lost yet.
  | { status: 'RETRY'; reason: 'COPY' | 'CAP_COUNT' | 'CAP_BYTES' | 'DISK_FULL' | 'ERROR' }
  // Can never become a draft (not an image, empty, too large): the envelope is removed so it isn't retried forever.
  | { status: 'REJECTED' };

export interface CaptureSink { create(input: CreateInput): Promise<CreateResult> }

// The durable handoff for a v2 envelope. Order is the safety argument:
//   1 copy + verify the image  2 create the Inbox record (keyed on the envelope id)  3 write the ledger  4 delete the envelope.
// A crash or failure before step 2 commits leaves the envelope untouched (retryable). A crash after step 2 replays
// into the same record (captureId = envelope id), so there is never a second draft. The envelope is deleted only
// after the ledger write succeeded; if the ledger fails the envelope stays and the replay is a no-op duplicate.
export async function importEnvelopeToInbox(
  bridge: ShareBridge,
  envelope: PendingShareEnvelope,
  opts: {
    ownerUid: string;
    ledger: ImportLedger;
    captures: CaptureSink;
    cacheFileUri: (id: string) => string;
    verifyAttachment: (uri: string) => boolean | Promise<boolean>;
    removeCache: (uri: string) => void | Promise<void>;
    candidateFor: (envelope: PendingShareEnvelope) => CaptureCandidate | undefined;
    // Further transactions found in the same text: each becomes its own draft, id `<envelope id>-<n>`, so a replay is idempotent.
    extraCandidatesFor?: (envelope: PendingShareEnvelope) => CaptureCandidate[];
    // Groups this account can still write to; an envelope's group becomes only a *suggestion*.
    writableGroupIds: readonly string[];
  },
): Promise<ImportOutcome> {
  const id = envelope.candidateId;
  let cacheUri: string | undefined;
  try {
    if (envelope.sourceKind === 'IMAGE') {
      const dest = opts.cacheFileUri(id);
      const copied = await bridge.copyAttachment(id, dest).catch(() => false);
      if (!copied) return { status: 'RETRY', reason: 'COPY' };
      cacheUri = dest;
      const ok = await Promise.resolve(opts.verifyAttachment(dest)).catch(() => false);
      if (!ok) return { status: 'RETRY', reason: 'COPY' };
    }
    const target = envelope.targetGroupId;
    let result: CreateResult;
    try {
      result = await opts.captures.create({
        ownerUid: opts.ownerUid,
        source: envelope.sourceKind === 'IMAGE' ? 'SHARE_IMAGE' : 'SHARE_TEXT',
        sourceUri: cacheUri,
        candidate: opts.candidateFor(envelope),
        suggestedGroupId: target && opts.writableGroupIds.includes(target) ? target : undefined,
        captureId: id,
        dedupeKey: `share:${id}`,
        allowOverflow: true,
      });
    } catch {
      return { status: 'RETRY', reason: 'ERROR' };
    }
    if (!result.ok) {
      switch (result.reason) {
        case 'CAP_COUNT': case 'CAP_BYTES': case 'DISK_FULL': case 'ERROR':
          return { status: 'RETRY', reason: result.reason };
        default: { // INVALID, BAD_FILE, TOO_LARGE
          await opts.ledger.add(id).then(() => bridge.deletePending(id)).catch(() => undefined);
          return { status: 'REJECTED' };
        }
      }
    }
    // The other transactions of a multi-transaction text; a failure here retries the whole envelope (the first is a no-op replay).
    const extras = opts.extraCandidatesFor?.(envelope) ?? [];
    for (let k = 0; k < extras.length; k++) {
      try {
        const more = await opts.captures.create({
          ownerUid: opts.ownerUid, source: 'SHARE_TEXT', candidate: extras[k],
          suggestedGroupId: target && opts.writableGroupIds.includes(target) ? target : undefined,
          captureId: `${id}-${k + 1}`, dedupeKey: `share:${id}-${k + 1}`, allowOverflow: true,
        });
        if (!more.ok) return { status: 'RETRY', reason: more.reason === 'CAP_COUNT' || more.reason === 'CAP_BYTES' || more.reason === 'DISK_FULL' ? more.reason : 'ERROR' };
      } catch {
        return { status: 'RETRY', reason: 'ERROR' };
      }
    }
    // Committed. From here the envelope may only be removed after the ledger holds the id.
    try {
      await opts.ledger.add(id);
      await bridge.deletePending(id);
    } catch {
      // Left pending: the next scan replays into the same record (duplicate: true) and finishes the cleanup.
    }
    return { status: 'IMPORTED', captureId: result.draft.captureId, duplicate: result.duplicate };
  } finally {
    if (cacheUri) await Promise.resolve(opts.removeCache(cacheUri)).catch(() => undefined);
  }
}

export interface ClaimedShare {
  candidateId: string;
  payload: { value: string; shareType: 'text' | 'url' | 'image'; mimeType: string };
  attachmentUri?: string;
  // The envelope's group, only when this account can still write to it (membership revalidated).
  initialGroupId: string | null;
  groupUnavailable: boolean;
  // Records the id and deletes the App Group envelope. Call once the review is over (added, cancelled,
  // expired or left). Idempotent. Until then the envelope stays pending, so a kill mid-review is recoverable.
  complete: () => Promise<void>;
}

// Copies and verifies any attachment into app storage and hands the item to the review screen. It does NOT
// record the id or delete the App Group envelope: the app-cache copy is swept on the next launch, so
// marking the import done here would lose the share if the app died mid-review. `complete()` does that
// when the review ends. Re-claiming a still-pending envelope is idempotent (the cache copy is overwritten).
// A failed or implausible copy leaves the item pending (the 24h envelope TTL still bounds it) for a retry.
export async function claimEnvelope(
  bridge: ShareBridge,
  envelope: PendingShareEnvelope,
  opts: {
    ledger: ImportLedger;
    cacheFileUri: (id: string) => string;
    writableGroupIds: readonly string[];
    // Confirms the copied file exists and has plausible bytes. Absent in unit tests of the policy only.
    verifyAttachment?: (uri: string) => boolean | Promise<boolean>;
  },
): Promise<ClaimedShare | null> {
  const id = envelope.candidateId;
  let completion: Promise<void> | null = null;
  const complete = () => {
    // A failed ledger write must not delete the envelope: it stays pending and is retried.
    completion ??= opts.ledger.add(id).then(() => bridge.deletePending(id).catch(() => undefined)).catch(() => { completion = null; });
    return completion;
  };
  let attachmentUri: string | undefined;
  if (envelope.sourceKind === 'IMAGE') {
    const dest = opts.cacheFileUri(id);
    const copied = await bridge.copyAttachment(id, dest).catch(() => false);
    if (!copied) return null;
    const ok = opts.verifyAttachment ? await Promise.resolve(opts.verifyAttachment(dest)).catch(() => false) : true;
    if (!ok) return null;
    attachmentUri = dest;
  }
  const payload = envelopeToPayload(envelope, attachmentUri);
  if (!payload) {
    await complete(); // can never be shown: drop it rather than retry forever
    return null;
  }
  const target = envelope.targetGroupId;
  const valid = !!target && opts.writableGroupIds.includes(target);
  return { candidateId: id, payload, attachmentUri, initialGroupId: valid ? target! : null, groupUnavailable: !!target && !valid, complete };
}

// Publishes the group snapshot when it changed (or is getting old), clears it when no writable group
// remains or the account is gone. Returns the new "last published" marker.
export async function syncSnapshot(
  bridge: ShareBridge,
  opts: { uidHash: string | null; groups: readonly SnapshotSourceGroup[]; now: number; last: { key: string; at: number } | null },
): Promise<{ key: string; at: number } | null> {
  const snapshot: ShareGroupSnapshot | null = opts.uidHash ? buildSnapshot(opts.uidHash, opts.groups, opts.now) : null;
  if (!snapshot) {
    // Also when nothing was published in this run: a snapshot from a previous run may remain.
    await bridge.clearSnapshot().catch(() => undefined);
    return null;
  }
  if (!shouldRepublish(opts.last, snapshot, opts.now)) return opts.last;
  await bridge.publishSnapshot(JSON.stringify(snapshot));
  return { key: snapshotKey(snapshot), at: opts.now };
}
