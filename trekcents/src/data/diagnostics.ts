// AT-045: errors can contain request bodies, signed URLs and user text.
// Diagnostics retain only fixed event names and recognized error codes.
import { isCommandErrorCode } from '../domain/commandErrors';

export type DiagnosticEvent = 'sync_failed' | 'receipt_sync_failed' | 'expense_preferences_failed' | 'receipt_cleanup_failed' | 'listener_failed' | 'push_register_failed';
const SDK_CODES = new Set([
  'permission-denied', 'unauthenticated', 'unavailable', 'deadline-exceeded',
  'resource-exhausted', 'failed-precondition', 'not-found', 'already-exists',
  'aborted', 'cancelled', 'internal', 'unknown', 'invalid-argument',
  'network-request-failed', 'too-many-requests',
]);

export function diagnosticCode(error: unknown): string {
  try {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (isCommandErrorCode(code)) return code;
    if (typeof code === 'string') {
      const normalized = code.replace(/^(?:auth|firestore|functions)\//, '');
      if (SDK_CODES.has(normalized)) return normalized;
    }
  } catch {
    // A throwing getter must not turn error reporting into another failure.
  }
  return 'unknown';
}

export function reportDiagnostic(event: DiagnosticEvent, error: unknown): void {
  console.warn('[trekcents]', event, diagnosticCode(error));
}
