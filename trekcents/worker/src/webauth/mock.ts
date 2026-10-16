import type { Env } from '../env';
import { log } from '../log';

// Deployments where WEB_AUTH_MODE=mock may run (identity design, phase 1 item 13). Named explicitly: an unset or unknown
// ENVIRONMENT is refused, so a production deploy missing its vars still can't mint test sessions.
const MOCK_ENVIRONMENTS = new Set(['development', 'test']);
let warned = false;

/**
 * Mock sign-in (the fake Google flow and the in-memory email outbox) needs both the mode and an allowlisted environment, and
 * is refused wherever live sign-in credentials exist: those mean a real deployment whatever its vars say. Refused mock mode
 * falls back to live sign-in, which is "not set up" unless real credentials exist.
 */
export function mockAuthEnabled(env: Env): boolean {
  if (env.WEB_AUTH_MODE !== 'mock') return false;
  const allowed = MOCK_ENVIRONMENTS.has(env.ENVIRONMENT?.trim() ?? '')
    && !env.GOOGLE_CLIENT_ID && !env.GOOGLE_CLIENT_SECRET && !env.RESEND_API_KEY;
  if (!allowed && !warned) {
    warned = true;
    log('mock-auth-refused', { name: env.ENVIRONMENT ?? 'unset' }); // web sign-in runs live
  }
  return allowed;
}
