import * as Sentry from '@sentry/react-native';
import { dropBreadcrumb, scrubEvent } from '../security/sentryScrub';

let started = false;

/** Crash reporting, off unless EXPO_PUBLIC_SENTRY_DSN is set at build time. See docs/RUNBOOK_BACKUP_ROLLBACK.md (Crash reporting). */
export function initSentry(dsn: string | undefined = process.env.EXPO_PUBLIC_SENTRY_DSN): boolean {
  const d = dsn?.trim();
  if (started || !d) return false;
  started = true;
  Sentry.init({
    dsn: d,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableUserInteractionTracing: false,
    enableAutoPerformanceTracing: false,
    enableAutoSessionTracking: false,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: dropBreadcrumb,
    // No breadcrumb, replay or feedback integrations: they capture console output, requests and UI text.
    integrations: (defaults) => defaults.filter((i) => !/breadcrumb|replay|feedback|screenshot|viewhierarchy/i.test(i.name)),
  });
  return true;
}
