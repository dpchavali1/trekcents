import { describe, expect, it } from 'vitest';
import { dropBreadcrumb, scrubEvent } from '../../src/security/sentryScrub';
import { initSentry } from '../src/observability/sentry';

describe('web Sentry', () => {
  it('stays off without a DSN', () => {
    expect(initSentry(undefined)).toBe(false);
    expect(initSentry('  ')).toBe(false);
  });
  it('uses the shared scrubber', () => {
    const out = JSON.stringify(scrubEvent({ message: 'x a@b.co /join/aB3dE5gH7jK9mN1pQ3sT5vX7z', user: { email: 'a@b.co' }, request: { url: '/g/secret' } }));
    expect(out).not.toMatch(/a@b\.co|aB3dE5|secret|user|request/);
    expect(dropBreadcrumb()).toBeNull();
  });
});
