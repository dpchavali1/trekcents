import { describe, expect, it } from 'vitest';
import { dropBreadcrumb, scrubEvent, scrubText, scrubUrl } from '../../src/security/sentryScrub';
import { commandError, errorResponse } from '../src/errors';
import { sentryOptions } from '../src/sentry';
import type { Env } from '../src/env';

const TOKEN = 'aB3dE5gH7jK9mN1pQ3sT5vX7zC9eF1h';

describe('worker Sentry', () => {
  it('is off without SENTRY_DSN', () => {
    expect(sentryOptions({} as Env)).toBeUndefined();
    expect(sentryOptions({ SENTRY_DSN: ' ' } as Env)).toBeUndefined();
  });
  it('is configured with no tracing, breadcrumbs or data collection when a DSN is set', () => {
    const o = sentryOptions({ SENTRY_DSN: 'https://k@o1.ingest.sentry.io/2', ENVIRONMENT: 'production' } as Env)!;
    expect(o.tracesSampleRate).toBe(0);
    expect(o.maxBreadcrumbs).toBe(0);
    expect(o.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false });
  });
  it('responds to expected and unexpected errors as before', async () => {
    expect((await errorResponse(commandError('not-found', 'NOT_FOUND' as never, 'x'))).status).toBe(404);
    expect((await errorResponse(new Error('boom jane@example.com'))).status).toBe(500);
  });
  it('scrubs tokens, e-mails, amounts and request data', () => {
    expect(scrubUrl(`/join/${TOKEN}`)).toBe('/join/:token');
    expect(scrubText('jane@example.com owes $12.50')).toBe('[email] owes [amount]');
    const out = JSON.stringify(scrubEvent({ user: { email: 'a@b.co' }, request: { url: `/g/${TOKEN}`, headers: { cookie: 'x' } }, extra: { n: 'Jane' }, exception: { values: [{ type: 'Error', value: `bad ${TOKEN}` }] } }));
    expect(out).not.toMatch(/a@b\.co|aB3dE5|cookie|Jane|"request"|"user"/);
    expect(dropBreadcrumb()).toBeNull();
  });
});
