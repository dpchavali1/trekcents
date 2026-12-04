import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requireHuman } from '../src/turnstile';
import type { Env } from '../src/env';

const live = (over: Partial<Env> = {}): Env => ({ ...env, WEB_AUTH_MODE: 'live', TURNSTILE_SECRET: 'test-secret', TURNSTILE_ENFORCE: 'true', ...over }) as Env;
const siteverify = (success: boolean | Error) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    if (success instanceof Error) throw success;
    return Response.json({ success });
  });
const reason = async (p: Promise<unknown>) => p.then(() => null, (e: { extra?: { reason?: string } }) => e.extra?.reason ?? 'other');

afterEach(() => vi.restoreAllMocks());

describe('Turnstile human check on the sign-in code request', () => {
  it('enforced: no token is refused, without calling Cloudflare', async () => {
    const f = siteverify(true);
    expect(await reason(requireHuman(live(), undefined, '1.2.3.4'))).toBe('HUMAN_CHECK_NEEDED');
    expect(await reason(requireHuman(live(), '', '1.2.3.4'))).toBe('HUMAN_CHECK_NEEDED');
    expect(f).not.toHaveBeenCalled();
  });

  it('enforced: a good token passes, a rejected one fails, and the secret is sent to Cloudflare only', async () => {
    const f = siteverify(true);
    expect(await reason(requireHuman(live(), 'tok', '1.2.3.4'))).toBeNull();
    expect(String((f.mock.calls[0]![1] as RequestInit).body)).toContain('response=tok');
    siteverify(false);
    expect(await reason(requireHuman(live(), 'tok', '1.2.3.4'))).toBe('HUMAN_CHECK_FAILED');
  });

  it('enforced: Cloudflare unreachable fails closed', async () => {
    siteverify(new Error('network'));
    expect(await reason(requireHuman(live(), 'tok', '1.2.3.4'))).toBe('other');
  });

  it('not enforced: no token, a bad token and an outage all pass, so old app builds keep signing in', async () => {
    const off = live({ TURNSTILE_ENFORCE: 'false' });
    expect(await reason(requireHuman(off, undefined, '1.2.3.4'))).toBeNull();
    siteverify(false);
    expect(await reason(requireHuman(off, 'tok', '1.2.3.4'))).toBeNull();
    siteverify(new Error('network'));
    expect(await reason(requireHuman(off, 'tok', '1.2.3.4'))).toBeNull();
  });

  it('no secret set: never enforced', async () => {
    expect(await reason(requireHuman(live({ TURNSTILE_SECRET: undefined }), undefined, '1.2.3.4'))).toBeNull();
  });
});
