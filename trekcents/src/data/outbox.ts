// Per-operation sync state machine and retry policy (spec 6.2, TC-SYNC-002).
// Pure: the repo and sync worker persist whatever this returns.
export type OpState = 'LOCAL_SAVED' | 'PENDING_UPLOAD' | 'SYNCING' | 'SYNCED' | 'NEEDS_ATTENTION';

export interface OpStatus {
  state: OpState;
  attempts: number;
  nextAttemptAt: number;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
}

// Transient failures retry with backoff; everything else waits for the user.
// Rate limits and permission/quota errors stay distinct from offline (spec 6.4).
export type SyncFailure =
  | { kind: 'offline' }
  | { kind: 'transient'; message: string }
  | { kind: 'rate-limited'; retryAfterMs: number }
  | { kind: 'permission-denied'; message: string }
  | { kind: 'over-quota'; message: string }
  | { kind: 'conflict'; message: string }
  | { kind: 'rejected'; code: string; message: string };

export type OpEvent =
  | { type: 'READY' } // signed in and the worker is active
  | { type: 'SEND' }
  | { type: 'ACK' }
  | { type: 'FAIL'; failure: SyncFailure; now: number; random: number }
  | { type: 'RECOVER' } // app relaunched while a send was in flight
  | { type: 'RETRY'; now: number }; // user tapped "Try again"

export const BACKOFF_BASE_MS = 2_000;
export const BACKOFF_CAP_MS = 5 * 60_000;

// Equal jitter: half the exponential step is fixed, half is random, so a
// retry never fires immediately and devices don't retry in lockstep.
export function backoffMs(attempts: number, random: number): number {
  const step = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
  return Math.floor(step / 2 + random * (step / 2));
}

export function newOpStatus(): OpStatus {
  return { state: 'LOCAL_SAVED', attempts: 0, nextAttemptAt: 0, lastErrorCode: null, lastErrorMessage: null };
}

function invalid(s: OpStatus, e: OpEvent): never {
  throw new Error(`Invalid outbox transition ${s.state} + ${e.type}`);
}

export function transition(s: OpStatus, e: OpEvent): OpStatus {
  switch (e.type) {
    case 'READY':
      return s.state === 'LOCAL_SAVED' ? { ...s, state: 'PENDING_UPLOAD' } : invalid(s, e);
    case 'SEND':
      return s.state === 'PENDING_UPLOAD' ? { ...s, state: 'SYNCING', attempts: s.attempts + 1 } : invalid(s, e);
    case 'ACK':
      return s.state === 'SYNCING'
        ? { ...s, state: 'SYNCED', nextAttemptAt: 0, lastErrorCode: null, lastErrorMessage: null }
        : invalid(s, e);
    case 'RECOVER':
      return s.state === 'SYNCING' ? { ...s, state: 'PENDING_UPLOAD', nextAttemptAt: 0 } : invalid(s, e);
    case 'RETRY':
      return s.state === 'NEEDS_ATTENTION' || s.state === 'PENDING_UPLOAD'
        ? { ...s, state: 'PENDING_UPLOAD', attempts: 0, nextAttemptAt: e.now }
        : invalid(s, e);
    case 'FAIL':
      return s.state === 'SYNCING' ? fail(s, e.failure, e.now, e.random) : invalid(s, e);
  }
}

function fail(s: OpStatus, f: SyncFailure, now: number, random: number): OpStatus {
  const wait = backoffMs(s.attempts, random);
  switch (f.kind) {
    case 'offline':
      return { ...s, state: 'PENDING_UPLOAD', nextAttemptAt: now + wait, lastErrorCode: 'OFFLINE', lastErrorMessage: null };
    case 'transient':
      return { ...s, state: 'PENDING_UPLOAD', nextAttemptAt: now + wait, lastErrorCode: 'TRANSIENT', lastErrorMessage: f.message };
    case 'rate-limited':
      return {
        ...s,
        state: 'PENDING_UPLOAD',
        nextAttemptAt: now + Math.max(wait, f.retryAfterMs),
        lastErrorCode: 'RATE_LIMITED',
        lastErrorMessage: null,
      };
    case 'permission-denied':
      return attention(s, 'PERMISSION_DENIED', f.message);
    case 'over-quota':
      return attention(s, 'OVER_QUOTA', f.message);
    case 'conflict':
      return attention(s, 'CONFLICT', f.message);
    case 'rejected':
      return attention(s, f.code, f.message);
  }
}

function attention(s: OpStatus, code: string, message: string): OpStatus {
  return { ...s, state: 'NEEDS_ATTENTION', nextAttemptAt: 0, lastErrorCode: code, lastErrorMessage: message };
}

// User-facing status (spec 6.2). Never says "for everyone" before SYNCED.
// English only until T11 moves these into i18n.
export type UserSyncStatus = 'WAITING' | 'SYNCING' | 'SYNCED' | 'NEEDS_ATTENTION';

export function userStatus(state: OpState): UserSyncStatus {
  if (state === 'SYNCED') return 'SYNCED';
  if (state === 'SYNCING') return 'SYNCING';
  if (state === 'NEEDS_ATTENTION') return 'NEEDS_ATTENTION';
  return 'WAITING';
}

export function statusLabel(status: UserSyncStatus, reason?: string | null): string {
  switch (status) {
    case 'WAITING':
      return 'Saved on this phone · waiting to sync';
    case 'SYNCING':
      return 'Syncing';
    case 'SYNCED':
      return 'Synced with group';
    case 'NEEDS_ATTENTION':
      return 'Could not sync: ' + (reason || 'tap to review');
  }
}
