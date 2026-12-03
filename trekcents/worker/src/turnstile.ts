import type { Env } from './env';
import { commandError } from './errors';
import { log } from './log';
import { mockAuthEnabled } from './webauth/mock';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Required only when TURNSTILE_ENFORCE is "true" and a secret is set; otherwise a token is optional (old app builds keep working). */
export const turnstileEnforced = (env: Env) => env.TURNSTILE_ENFORCE === 'true' && !!env.TURNSTILE_SECRET && !mockAuthEnabled(env);

/**
 * Cloudflare Turnstile check before an emailed sign-in code is sent. A token is single use. Failures are generic: the
 * secret and the token never reach a message or log. When Cloudflare itself cannot be reached the request is refused
 * (fail closed), with a reason that tells the person to try again.
 */
export async function requireHuman(env: Env, token: unknown, ip: string): Promise<void> {
  const enforced = turnstileEnforced(env);
  const given = typeof token === 'string' && token.length > 0 && token.length <= 2048 ? token : null;
  if (!given) {
    if (enforced) throw commandError('permission-denied', 'ACCESS_DENIED', 'Human check needed.', { reason: 'HUMAN_CHECK_NEEDED' });
    return;
  }
  if (!env.TURNSTILE_SECRET || mockAuthEnabled(env)) return; // nothing to verify against
  let ok = false;
  try {
    const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: given });
    if (ip && ip !== 'unknown') form.set('remoteip', ip);
    const res = await fetch(SITEVERIFY, { method: 'POST', body: form });
    ok = res.ok && ((await res.json()) as { success?: boolean }).success === true;
  } catch {
    if (enforced) throw commandError('internal', 'NOT_CONFIGURED', 'Could not run the human check. Try again shortly.');
    return; // not enforcing yet: a Cloudflare outage must not block sign-in
  }
  if (!ok) {
    log('turnstile-failed', { reason: enforced ? 'enforced' : 'monitor' }, 'log');
    if (enforced) throw commandError('permission-denied', 'ACCESS_DENIED', 'Human check failed.', { reason: 'HUMAN_CHECK_FAILED' });
  }
}
