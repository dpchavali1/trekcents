import { STALE_MS as PUSH_TOKEN_STALE_MS } from './push';

// Daily housekeeping for short-lived auth rows (and push tokens past their 90 days). Rows are kept for a grace period after expiry so in-flight requests and
// support lookups still see them; revoked sessions follow the same rule.
const GRACE_MS = 24 * 60 * 60 * 1000;
// A flow lives 10 minutes and is rejected once expired, so only unexpired rows are in flight; keep a short margin for clock skew.
const AUTH_FLOW_GRACE_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export async function cleanupExpiredAuth(db: D1Database, now: number): Promise<Record<string, number>> {
  const cutoff = now - GRACE_MS;
  const run = async (sql: string, ...args: number[]) => (await db.prepare(sql).bind(...args).run()).meta.changes ?? 0;
  return {
    sessions: await run('DELETE FROM web_sessions WHERE absolute_expires_at < ?1 OR expires_at < ?1 OR (revoked_at IS NOT NULL AND revoked_at < ?1)', cutoff),
    nativeSessions: await run('DELETE FROM native_sessions WHERE idle_expires_at < ?1 OR (revoked_at IS NOT NULL AND revoked_at < ?1)', cutoff),
    authFlows:await run('DELETE FROM auth_flows WHERE expires_at < ?1', now - AUTH_FLOW_GRACE_MS),
    emailCodes: await run('DELETE FROM email_codes WHERE expires_at < ?1', cutoff),
    linkCodes: await run('DELETE FROM link_codes WHERE expires_at < ?1', cutoff),
    recoveryCodes: await run('DELETE FROM recovery_codes WHERE expires_at < ?1', cutoff),
    rateLimits: await run('DELETE FROM rate_limits WHERE window_start < ?1', now - RATE_LIMIT_MAX_AGE_MS),
    pushTokens: await run('DELETE FROM push_tokens WHERE updated_at < ?1', now - PUSH_TOKEN_STALE_MS),
  };
}
