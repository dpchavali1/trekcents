// The only way Worker code writes diagnostics. Events and fields are allowlisted, and values are numbers, booleans or short
// identifier-like strings, so invite tokens, receipt capability URLs, names, descriptions and e-mail addresses cannot be logged
// by accident. Errors are reduced to their class name; messages can embed user input.
const EVENTS = ['unhandled', 'turnstile-failed','receipt-cleanup', 'auth-cleanup', 'group-deletion', 'push-failed', 'push-send-failed', 'push-send-error', 'push-config-invalid', 'push-auth-failed', 'push-prefs-failed', 'push-apns-unconfigured', 'expense-push-failed', 'request-sweep', 'request-push-failed', 'rename-push-failed','finalize-failed', 'mock-auth-refused', 'native-refresh-reuse', 'receipt-upload-failed', 'auth-failed', 'email-lockout', 'traffic-report-failed'] as const;
const FIELDS = ['status', 'name', 'scanned', 'deleted', 'failed', 'count', 'purged', 'expired', 'strays', 'finalized', 'reminded', 'provider', 'reason'] as const;
export type LogEvent = (typeof EVENTS)[number];
type Fields = Partial<Record<(typeof FIELDS)[number], number | boolean | string>>;

const SAFE_STRING = /^[A-Za-z0-9_.:-]{1,40}$/;

export const errorName = (e: unknown): string => (e instanceof Error && SAFE_STRING.test(e.name) ? e.name : 'NonError');

export function sanitize(fields: Fields): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {};
  for (const k of FIELDS) {
    const v = fields[k];
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = SAFE_STRING.test(v) ? v : '[redacted]';
  }
  return out;
}

export function log(event: LogEvent, fields: Fields = {}, level: 'log' | 'error' = 'error'): void {
  if (!EVENTS.includes(event)) return;
  console[level](event, JSON.stringify(sanitize(fields)));
}
