import type { CloudflareOptions } from '@sentry/cloudflare';
import { dropBreadcrumb, NO_DATA_COLLECTION, scrubEvent } from '../../src/security/sentryScrub';
import type { Env } from './env';

const KEEP = ['FunctionToString', 'Dedupe', 'InboundFilters', 'LinkedErrors'];

/** Sentry options for `withSentry`. `undefined` (no SENTRY_DSN secret/var) makes the wrapper pass straight through. */
export function sentryOptions(env: Env): CloudflareOptions | undefined {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return undefined;
  return {
    dsn,
    environment: env.ENVIRONMENT?.trim() || 'development',
    tracesSampleRate: 0,
    maxBreadcrumbs: 0,
    dataCollection: NO_DATA_COLLECTION, // no request headers/cookies/query/body, no IP (v11 equivalent of sendDefaultPii: false)
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: dropBreadcrumb,
    // Request data, fetch/console instrumentation and Hono/cron integrations are all left out.
    integrations: (defaults) => defaults.filter((i) => KEEP.includes(i.name)),
  };
}
