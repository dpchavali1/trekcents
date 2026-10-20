import * as Sentry from '@sentry/browser';
import { dropBreadcrumb, NO_DATA_COLLECTION, scrubEvent } from '../../../src/security/sentryScrub';

let started = false;

/** Crash reporting, off unless VITE_SENTRY_DSN is set at build time. The CSP connect-src must also allow the ingest host (docs/RUNBOOK_BACKUP_ROLLBACK.md). */
export function initSentry(dsn: string | undefined = import.meta.env.VITE_SENTRY_DSN): boolean {
  const d = dsn?.trim();
  if (started || !d) return false;
  started = true;
  Sentry.init({
    dsn: d,
    dataCollection: NO_DATA_COLLECTION,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: dropBreadcrumb,
    // Only uncaught errors and unhandled rejections: no console, fetch, DOM-click or history breadcrumbs, no replay,
    // no request context, no browser-session/feedback integrations.
    integrations: (defaults) => defaults.filter((i) => ['GlobalHandlers', 'FunctionToString', 'Dedupe', 'InboundFilters', 'LinkedErrors'].includes(i.name)),
  });
  return true;
}

/** Report an error caught by the ErrorBoundary. Does nothing when Sentry was not initialised. */
export function reportError(error: unknown): void {
  if (started) Sentry.captureException(error);
}
