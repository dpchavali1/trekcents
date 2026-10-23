import { commandError } from '../errors';

// Recovery and web linking retire one uid in favour of another. They never move memberships, claims or votes (identity
// design I6): the retired uid must be a throwaway with nothing attached. This SQL condition is true when the uid bound to
// `p` (e.g. '?4') carries anything that ties it to a person: a membership (current or past), a participant it holds or once
// held, a group it created, a request, vote, settlement request, operation or audit entry.
export const hasHistory = (p: string) => `(EXISTS (SELECT 1 FROM access WHERE uid = ${p})
  OR EXISTS (SELECT 1 FROM participants WHERE claimed_by_uid = ${p} OR last_claimed_by_uid = ${p})
  OR EXISTS (SELECT 1 FROM groups WHERE created_by = ${p})
  OR EXISTS (SELECT 1 FROM change_requests WHERE requested_by = ${p})
  OR EXISTS (SELECT 1 FROM change_request_votes WHERE uid = ${p})
  OR EXISTS (SELECT 1 FROM settlement_requests WHERE requester_uid = ${p} OR recipient_uid = ${p})
  OR EXISTS (SELECT 1 FROM operations WHERE uid = ${p})
  OR EXISTS (SELECT 1 FROM audit WHERE actor_uid = ${p}))`;

export function isConstraintError(e: unknown): boolean {
  return e instanceof Error && /constraint|SQLITE_/i.test(e.message);
}

/** The redeem races other writers through its guards; retry the whole read-then-write a few times before giving up. */
export async function retryRedeem<T>(attempt: () => Promise<T>, onExhausted: () => Error): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await attempt();
    } catch (e) {
      if (!isConstraintError(e) || 'code' in (e as object)) throw e;
      if (i >= 3) throw onExhausted();
    }
  }
}

export const identityInUse = (message: string) => () => commandError('failed-precondition', 'IDENTITY_IN_USE', message);

/**
 * One budget per endpoint for redeeming 8-digit codes, shared by every caller and IP (identity design, phase 1 item 12).
 * A wrong guess names no account, so no per-code or per-target limit can exist, and anonymous uids and IPs are cheap. Every
 * attempt counts, hit or miss. With K live codes, an attacker holding the whole budget finds one with probability about
 * K × 120 / 10^8 an hour (about 1% a year for one live code). Spending it pauses redemption for everyone until the window
 * turns: the accepted cost until challenge-based proofs replace these codes.
 */
export const CODE_REDEEM_BUDGET = { limit: 120, windowMs: 3600_000 };

/**
 * Per calling account, a day at a time, charged BEFORE the shared budget so a throttled account never spends it. The
 * per-10-minute limits alone let one account take the whole hourly budget for itself; this caps what one account can burn at
 * 20 attempts a day (a person mistyping a code needs a handful). It does not stop an attacker who mints many accounts and
 * IPs: only challenge-based proofs do (see above).
 */
export const CODE_REDEEM_ACCOUNT_BUDGET = { limit: 20, windowMs: 24 * 3600_000 };
