// When the last sync pass finished and how it went, kept in memory for the support diagnostics copy.
// Never the error itself: only the fixed result and the time.
import type { ReceiptPassResult } from './receipts';
import type { PassResult } from './sync';

// ok: nothing left to send. pending: changes or photos still queued (backoff, dependencies, server verdict).
// offline: the server could not be reached. failed: something was rejected, or the pass itself threw.
export type SyncResult = 'ok' | 'pending' | 'offline' | 'failed';
export const SYNC_RESULTS: readonly SyncResult[] = ['ok', 'pending', 'offline', 'failed'];
let last: { at: number; result: SyncResult } | null = null;

export function recordSync(result: SyncResult, at: number): void {
  last = { at, result };
}

export function lastSync(): { at: number; result: SyncResult } | null {
  return last;
}

// A pass that resolves can still have failed: the workers report rejected and unreachable sends in their counts
// rather than by throwing. `photos` is null when the photo pass threw and undefined when it did not run.
export function syncOutcome(ops: PassResult, photos?: ReceiptPassResult | null): SyncResult {
  if (photos === null || ops.failed > ops.offline || (photos?.failed ?? 0) > 0) return 'failed';
  if (ops.offline > 0) return 'offline';
  // `outstanding`, not this pass's counts: a photo in backoff or awaiting its verdict does nothing in a pass.
  if (ops.waiting > 0 || (photos?.outstanding ?? 0) > 0) return 'pending';
  return 'ok';
}
