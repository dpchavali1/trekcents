import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorResponse } from '../src/errors';
import { errorName, log, sanitize } from '../src/log';

afterEach(() => vi.restoreAllMocks());

describe('diagnostics allowlist', () => {
  it('drops unknown fields and redacts anything that is not identifier-like', () => {
    const out = sanitize({ status: 'https://r2.example/receipt?X-Sig=abc', name: 'Priya Sharma', count: 3, evil: 'invite-token-123' } as never);
    expect(out).toEqual({ status: '[redacted]', name: '[redacted]', count: 3 });
  });

  it('logs an error by class name only, never its message', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    errorResponse(new TypeError('failed for /join/SECRETTOKEN and alice@example.com'));
    const printed = JSON.stringify(spy.mock.calls);
    expect(printed).toContain('TypeError');
    expect(printed).not.toMatch(/SECRETTOKEN|alice/);
    expect(errorName('a string with spaces')).toBe('NonError');
  });

  it('no Worker source calls console directly except the logger', async () => {
    // @ts-expect-error import.meta.glob is provided by Vite, not by the Workers types
    const files: Record<string, string> = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true });
    const offenders = Object.entries(files).filter(([f, src]) => !f.endsWith('/log.ts') && /\bconsole\./.test(src)).map(([f]) => f);
    expect(offenders).toEqual([]);
  });

  it('ignores an event that is not on the list', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    log('made-up' as never, { name: 'x' });
    expect(spy).not.toHaveBeenCalled();
  });
});
