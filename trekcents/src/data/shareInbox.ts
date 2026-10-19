// Main-app side of the iOS Share Extension hand-off (spec 15 "Main app import", 16). The native
// bridge is injected so the whole policy (reject unknown schema, purge expired, wrong account,
// idempotency by envelope id, delete after claim) is unit-tested without a device.
import { MAX_PENDING_ENVELOPES, buildSnapshot, envelopeToPayload, parseEnvelope, shouldRepublish, snapshotKey, type PendingShareEnvelope, type ShareGroupSnapshot, type SnapshotSourceGroup } from '../share/envelope';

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
}

export interface ImportLedger {
  has(id: string): Promise<boolean>;
  add(id: string): Promise<void>;
}

export type ScanOutcome = { envelopes: PendingShareEnvelope[]; purged: number };

// Safely enumerate, reject, purge. Items that are valid, unexpired, for this account and not
// already imported remain on disk (oldest first) until the user opens one.
export async function scanInbox(bridge: ShareBridge, opts: { uid: string | null; now: number; ledger: ImportLedger }): Promise<ScanOutcome> {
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
    } else if (opts.uid === null || check.envelope.uid !== opts.uid) {
      await drop(check.envelope.candidateId); // another account's item is never revealed
    } else if (await opts.ledger.has(check.envelope.candidateId)) {
      await drop(check.envelope.candidateId); // idempotent: this id was already imported
    } else {
      keep.push(check.envelope);
    }
  }
  keep.sort((a, b) => a.createdAt - b.createdAt);
  // Anything beyond the cap is dropped rather than queued without bound.
  for (const extra of keep.splice(MAX_PENDING_ENVELOPES)) await drop(extra.candidateId);
  return { envelopes: keep, purged };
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
  opts: { uid: string | null; groups: readonly SnapshotSourceGroup[]; now: number; last: { key: string; at: number } | null },
): Promise<{ key: string; at: number } | null> {
  const snapshot: ShareGroupSnapshot | null = opts.uid ? buildSnapshot(opts.uid, opts.groups, opts.now) : null;
  if (!snapshot) {
    // Also when nothing was published in this run: a snapshot from a previous run may remain.
    await bridge.clearSnapshot().catch(() => undefined);
    return null;
  }
  if (!shouldRepublish(opts.last, snapshot, opts.now)) return opts.last;
  await bridge.publishSnapshot(JSON.stringify(snapshot));
  return { key: snapshotKey(snapshot), at: opts.now };
}
