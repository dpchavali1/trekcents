// When the last sync pass finished and how it went, kept in memory for the support diagnostics copy.
// Never the error itself: only the fixed result and the time.
import type { ReceiptPassResult } from './receipts';
import type { PassResult } from './sync';

// ok: nothing left to send. pending: changes or photos still queued (backoff, dependencies, server verdict).
// offline: the server could not be reached. failed: something was rejected, or the pass itself threw.
export type SyncResult = 'ok' | 'pending' | 'offline' | 'failed';
export const SYNC_RESULTS: readonly SyncResult[] = ['ok', 'pending', 'offline', 'failed'];
let last: { at: number; result: SyncResult } | null = null;

const reconnectListeners = new Set<() => void>();
// Set by an offline pass; cleared only by a pass that got an answer from the server. A pass that sent nothing
// (every change still in backoff) says nothing about the network, so it neither clears this nor signals a reconnect.
let unreachable = false;

/** `reached`: this pass got a response from the server (see `reachedServer`). */
export function recordSync(result: SyncResult, at: number, reached = false): void {
  if (result === 'offline') unreachable = true;
  else if (unreachable && reached) {
    unreachable = false;
    reconnectListeners.forEach((l) => l());
  }
  // Until the server answers, a quiet "pending" pass still reads as offline in the diagnostics.
  last = { at, result: unreachable && result === 'pending' ? 'offline' : result };
}

// A send that was applied or rejected, or a photo the server took, proves the server answered. Skipped (backoff)
// and unreachable sends don't; nor does a failed photo, which may not have got through.
export function reachedServer(ops: PassResult, photos?: ReceiptPassResult | null): boolean {
  return ops.synced > 0 || ops.failed > ops.offline || (photos?.uploaded ?? 0) > 0 || (photos?.ready ?? 0) > 0;
}

/** Called when a sync pass reaches the server after one that could not: the app's stand-in for an "online" event. */
export function onReconnect(fn: () => void): () => void {
  reconnectListeners.add(fn);
  return () => { reconnectListeners.delete(fn); };
}

export function lastSync(): { at: number; result: SyncResult } | null {
  return last;
}

// A pass that resolves can still have failed: the workers report rejected and unreachable sends in their counts
// rather than by throwing. `photos` is null when the photo pass threw and undefined when it did not run.
export function syncOutcome(ops: PassResult, photos?: ReceiptPassResult | null): SyncResult {
  // `stuck`: rejected on an earlier pass and still waiting for the user, so the result stays failed until they act.
  if (photos === null || ops.failed > ops.offline || ops.stuck > 0 || (photos?.failed ?? 0) > 0 || (photos?.stuck ?? 0) > 0) return 'failed';
  if (ops.offline > 0) return 'offline';
  // `outstanding`, not this pass's counts: a photo in backoff or awaiting its verdict does nothing in a pass.
  if (ops.waiting > 0 || (photos?.outstanding ?? 0) > 0) return 'pending';
  return 'ok';
}
