// iOS Share Extension hand-off (spec 12, 15, 16). The extension writes a pending envelope and a
// group snapshot into the App Group; the main app re-validates both here as hostile input,
// because any process with the same App Group (or a corrupted file) could have produced them.
// Pure and platform-free so it is unit-tested without a device.
import { MAX_SHARED_TEXT_INPUT } from './sanitize';
import type { ShareSourceKind } from './parser';
import { UID_HASH } from './ownerBinding';

// v1 (before PR 02b) names the account by raw `uid` and always reviews directly; v2 names it by `uidHash` and goes to
// the Inbox. v1 files already pending at upgrade stay readable (legacy direct review); nothing writes v1 any more.
export const ENVELOPE_SCHEMA_V1 = 1;
export const ENVELOPE_SCHEMA = 2;
export const SNAPSHOT_SCHEMA = 2;
// Spec 12: an App Group envelope never lives longer than 24 hours.
export const ENVELOPE_MAX_TTL_MS = 24 * 60 * 60 * 1000;
// A small tolerance so a clock a little ahead of the extension's does not reject a fresh item.
export const ENVELOPE_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_ENVELOPE_BYTES = 512 * 1024;
export const MAX_PENDING_ENVELOPES = 10;
// Spec 16: the snapshot is only a picker convenience. Past the soft age the extension warns that
// the list may be out of date; past the hard age it refuses to list groups at all.
export const SNAPSHOT_SOFT_AGE_MS = 24 * 60 * 60 * 1000;
export const SNAPSHOT_HARD_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GROUP_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface PendingShareEnvelope {
  schemaVersion: number;
  candidateId: string; // the idempotency key
  uid?: string; // v1 only: the account whose snapshot the extension used
  uidHash?: string; // v2 only: SHA-256(uid + per-install salt) from the owner binding; never a raw uid
  targetGroupId?: string;
  sourceKind: ShareSourceKind;
  // Raw text is parsed by the main app with the same parser as Android; the extension never parses.
  text?: string;
  attachmentRelativePath?: string; // `<candidateId>.jpg`, resolved by the native module only
  createdAt: number;
  expiresAt: number;
}

export type EnvelopeCheck =
  | { ok: true; envelope: PendingShareEnvelope }
  | { ok: false; reason: 'INVALID' | 'SCHEMA' | 'EXPIRED' | 'TOO_LARGE' };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// `fileId` is the id taken from the file name; a file whose content names another id is tampered.
export function parseEnvelope(json: string, fileId: string, now: number): EnvelopeCheck {
  if (json.length > MAX_ENVELOPE_BYTES) return { ok: false, reason: 'TOO_LARGE' };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, reason: 'INVALID' };
  }
  if (!isRecord(raw)) return { ok: false, reason: 'INVALID' };
  const version = raw.schemaVersion;
  if (version !== ENVELOPE_SCHEMA && version !== ENVELOPE_SCHEMA_V1) return { ok: false, reason: 'SCHEMA' }; // fail closed
  const { candidateId, uid, uidHash, targetGroupId, sourceKind, text, attachmentRelativePath, createdAt, expiresAt } = raw;
  if (typeof candidateId !== 'string' || !ID.test(candidateId) || candidateId !== fileId) return { ok: false, reason: 'INVALID' };
  if (version === ENVELOPE_SCHEMA_V1) {
    if (uidHash !== undefined || typeof uid !== 'string' || uid.length === 0 || uid.length > 256) return { ok: false, reason: 'INVALID' };
  } else if (uid !== undefined || typeof uidHash !== 'string' || !UID_HASH.test(uidHash)) {
    return { ok: false, reason: 'INVALID' };
  }
  if (targetGroupId !== undefined && (typeof targetGroupId !== 'string' || !GROUP_ID.test(targetGroupId))) return { ok: false, reason: 'INVALID' };
  if (sourceKind !== 'TEXT' && sourceKind !== 'URL' && sourceKind !== 'IMAGE') return { ok: false, reason: 'INVALID' };
  if (typeof createdAt !== 'number' || typeof expiresAt !== 'number' || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) return { ok: false, reason: 'INVALID' };
  // A tampered envelope cannot extend its own life beyond the 24 hour cap.
  if (expiresAt <= createdAt || expiresAt - createdAt > ENVELOPE_MAX_TTL_MS) return { ok: false, reason: 'INVALID' };
  if (createdAt > now + ENVELOPE_CLOCK_SKEW_MS) return { ok: false, reason: 'INVALID' };
  if (now >= expiresAt) return { ok: false, reason: 'EXPIRED' };
  if (sourceKind === 'IMAGE') {
    if (text !== undefined || attachmentRelativePath !== `${candidateId}.jpg`) return { ok: false, reason: 'INVALID' };
  } else {
    if (attachmentRelativePath !== undefined || typeof text !== 'string' || text.length === 0) return { ok: false, reason: 'INVALID' };
    if (text.length > MAX_SHARED_TEXT_INPUT) return { ok: false, reason: 'TOO_LARGE' };
  }
  return {
    ok: true,
    envelope: {
      schemaVersion: version,
      candidateId,
      ...(typeof uid === 'string' && { uid }),
      ...(typeof uidHash === 'string' && { uidHash }),
      ...(targetGroupId !== undefined && { targetGroupId }),
      sourceKind,
      ...(typeof text === 'string' && { text }),
      ...(typeof attachmentRelativePath === 'string' && { attachmentRelativePath }),
      createdAt,
      expiresAt,
    },
  };
}

// The exact shape ShareImportScreen already consumes from Android's expo-sharing payloads, so the
// iOS item goes through the same validation, parser, review and Add path.
export function envelopeToPayload(envelope: PendingShareEnvelope, attachmentUri?: string): { value: string; shareType: 'text' | 'url' | 'image'; mimeType: string } | null {
  if (envelope.sourceKind === 'IMAGE') {
    return attachmentUri ? { value: attachmentUri, shareType: 'image', mimeType: 'image/jpeg' } : null;
  }
  if (typeof envelope.text !== 'string') return null;
  return { value: envelope.text, shareType: envelope.sourceKind === 'URL' ? 'url' : 'text', mimeType: 'text/plain' };
}

// --- snapshot -------------------------------------------------------------------------------

export interface ShareGroupSnapshot {
  schemaVersion: number;
  generatedAt: number;
  uidHash: string; // v2: the owner-binding hash, never a raw uid
  groups: SnapshotSourceGroup[];
}

export interface SnapshotSourceGroup {
  groupId: string;
  name: string;
  currencyCode: string;
  role: 'owner' | 'editor' | 'viewer';
  revoked: boolean;
  archived: boolean;
}

// Only what the picker needs, and only groups this account can write to (spec 15, 16). Nothing
// about expenses, balances, tokens or secrets is ever copied in here.
export function buildSnapshot(uidHash: string, groups: readonly SnapshotSourceGroup[], now: number): ShareGroupSnapshot | null {
  const writable = groups.filter((g) => !g.revoked && !g.archived && g.role !== 'viewer');
  if (!uidHash || writable.length === 0) return null; // no writable group: nothing to publish, clear instead
  return {
    schemaVersion: SNAPSHOT_SCHEMA,
    generatedAt: now,
    uidHash,
    groups: writable.map((g) => ({
      groupId: g.groupId,
      name: g.name,
      currencyCode: g.currencyCode,
      role: g.role,
      revoked: false,
      archived: false,
    })),
  };
}

// A republish with identical groups is skipped unless the old one is getting stale.
export const snapshotKey = (s: ShareGroupSnapshot): string => JSON.stringify([s.uidHash, s.groups]);

export function shouldRepublish(last: { key: string; at: number } | null, next: ShareGroupSnapshot, now: number): boolean {
  return !last || last.key !== snapshotKey(next) || now - last.at >= SNAPSHOT_SOFT_AGE_MS / 2;
}

// The same freshness rules the Swift extension applies, kept here so they have a tested definition.
export type SnapshotState = 'FRESH' | 'STALE' | 'EXPIRED' | 'WRONG_ACCOUNT';
export function snapshotState(snapshot: Pick<ShareGroupSnapshot, 'uidHash' | 'generatedAt'>, currentHash: string | null, now: number): SnapshotState {
  if (currentHash !== null && snapshot.uidHash !== currentHash) return 'WRONG_ACCOUNT';
  const age = now - snapshot.generatedAt;
  if (age >= SNAPSHOT_HARD_AGE_MS || age < -ENVELOPE_CLOCK_SKEW_MS) return 'EXPIRED';
  return age >= SNAPSHOT_SOFT_AGE_MS ? 'STALE' : 'FRESH';
}
