// When the last sync pass finished and whether it worked, kept in memory for the support diagnostics copy.
// Never the error itself: only the fixed result and the time.
export type SyncResult = 'ok' | 'failed';
let last: { at: number; result: SyncResult } | null = null;

export function recordSync(result: SyncResult, at: number): void {
  last = { at, result };
}

export function lastSync(): { at: number; result: SyncResult } | null {
  return last;
}
