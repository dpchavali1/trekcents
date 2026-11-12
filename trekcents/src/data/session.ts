// Cloud-only actions (create/join a group, spec 3.1) need network and a
// signed-in user. This wrapper reports success only when the server call
// resolves, never on a timeout or a queued write (AT-037). Firebase-free
// so it can be unit tested; device wiring is in ./cloud.
import type { CommandErrorCode } from '../domain/commandErrors';
import { isCommandErrorCode } from '../domain/commandErrors';

export type CloudResult<T> = { ok: true; value: T } | { ok: false; code: CommandErrorCode };

export interface SessionDeps {
  // Must wait for persisted auth to load; a premature null would mint a
  // new anonymous uid and orphan the old uid's group access.
  currentUid(): Promise<string | null>;
  signInAnonymously(): Promise<string>;
}

// Codes that mean "couldn't reach the server": cloud.ts's own, plus the Firebase ones V1 paths may still raise.
const NETWORK_CODES = new Set([
  'network-error',
  'timeout',
  'auth/network-request-failed',
  'functions/unavailable',
  'functions/deadline-exceeded',
  'unavailable',
  'deadline-exceeded',
]);

export function isNetworkError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && NETWORK_CODES.has(code);
}

export function toCommandErrorCode(e: unknown): CommandErrorCode {
  const err = e as { code?: unknown; details?: { code?: unknown } } | null;
  if (isCommandErrorCode(err?.details?.code)) return err.details.code;
  if (typeof err?.code === 'string') {
    if (isNetworkError(err)) return 'OFFLINE';
    if (err.code.startsWith('auth/') || err.code.endsWith('unauthenticated')) return 'AUTH_REQUIRED';
  }
  throw e; // unknown failure: let the caller's error boundary see it, don't relabel it
}

export async function ensureSession(deps: SessionDeps | null): Promise<CloudResult<string>> {
  if (!deps) return { ok: false, code: 'NOT_CONFIGURED' };
  const uid = await deps.currentUid();
  if (uid) return { ok: true, value: uid };
  try {
    return { ok: true, value: await deps.signInAnonymously() };
  } catch (e) {
    return { ok: false, code: toCommandErrorCode(e) };
  }
}

export async function runCloudCommand<T>(
  deps: SessionDeps | null,
  call: (uid: string) => Promise<T>,
): Promise<CloudResult<T>> {
  const session = await ensureSession(deps);
  if (!session.ok) return session;
  try {
    return { ok: true, value: await call(session.value) };
  } catch (e) {
    return { ok: false, code: toCommandErrorCode(e) };
  }
}

// English for now; T11 moves these into i18n.
export function cloudErrorMessage(code: CommandErrorCode): string {
  switch (code) {
    case 'OFFLINE':
      return "You're offline. Creating or joining a group needs internet. Nothing was created. Your existing groups still work offline.";
    case 'AUTH_REQUIRED':
      return "We couldn't sign you in, so nothing was created. Check your connection and try again.";
    case 'SERVICE_BUSY':
      return "Can't reach MoniSplit right now. It will try again shortly.";
    case 'NOT_CONFIGURED':
      return 'Cloud groups are not set up in this build.';
    case 'ACCESS_DENIED':
      return "This group isn't available to you.";
    case 'ACCESS_REVOKED':
      return 'Your access to this group was removed.';
    case 'ROLE_FORBIDDEN':
      return "Your role in this group can't do that.";
    case 'CATEGORY_DUPLICATE':
      return 'A category with that name already exists. Choose it or use another name.';
    case 'CATEGORY_ARCHIVED':
      return 'This category is archived. Choose another category.';
    case 'INVALID_ARGUMENT':
      return 'Something in the request was not valid.';
    case 'CONFLICT':
      return 'Someone else changed this first. Review the latest version.';
    case 'OPERATION_REUSED':
      return 'This change clashed with an earlier one. Try again.';
    case 'PAYER_BEFORE_JOIN':
      return 'This person paid for something before that date. Change that expense first.';
    case 'EXPENSE_DELETED':
      return 'This expense was deleted';
    case 'LIMIT_REACHED':
      return 'This group has reached its limit.';
    case 'RATE_LIMITED':
      return 'Too many attempts. Wait a little and try again.';
    case 'INVITE_INVALID':
      return 'This invite has expired or was turned off. Ask the organizer for a new invite.';
    case 'RECEIPT_UNAVAILABLE':
      return "This photo isn't available yet.";
    case 'PARTICIPANT_CLAIMED':
      return 'Someone else in the group already picked this name.';
    case 'LINK_CODE_INVALID':
      return 'That code has expired or was already used. Get a new one on your phone.';
    case 'ALREADY_LINKED':
      return 'This phone is already linked to a web account.';
    case 'RECOVERY_CODE_INVALID':
      return 'That recovery code has expired or was already used. Make a new one on the web.';
    case 'BALANCE_NOT_ZERO':
      return "This person's balance isn't settled yet. Settle it first.";
    case 'PENDING_REQUESTS':
      return 'A request for this person is still waiting for answers.';
    case 'APPROVAL_REQUIRED':
      return 'This group needs everyone affected to approve this change.';
    case 'OWNER_MUST_TRANSFER':
      return "You're the only owner. Make someone else the owner first.";
    case 'GROUP_HAS_MEMBERS':
      return 'Other people are in this group, so it can only be left, not deleted.';
    case 'REQUEST_CLOSED':
      return 'This request is no longer active.';
    case 'REQUEST_STALE':
      return 'People or costs this affects changed after it was proposed. Ask again.';
    case 'NOT_ELIGIBLE':
      return "You can't do that right now.";
    case 'TOO_EARLY':
      return 'They still have time to answer. You can confirm it for them two days after it was sent.';
    case 'NO_RECIPIENT':
      return "That person isn't using MoniSplit on their own phone, so there is nobody to notify. Use Remind to share a message instead.";
    case 'PARTICIPANT_HAS_HISTORY':
      return 'This person already has expenses or repayments. Add yourself as a new person instead.';
    case 'CLAIM_APPROVAL_REQUIRED':
      return 'An owner always approves who people say they are.';
    case 'UNLINKED_CONSENT_REQUIRED':
      return "Someone this affects hasn't joined the group, and nobody can agree for them. Invite them to join first.";
    case 'RECEIVER_LEFT':
      return "This person has left the group, so they can't confirm this payment.";
    case 'OWNERLESS_CONFIRMATION_REQUIRED':
      return "You're the only owner of a group. Hand it to someone else first, or confirm it can go on with no owner.";
    case 'GROUP_OWNERLESS':
      return "This group has no owner, and nobody can take it over.";
    case 'IDENTITY_IN_USE':
      return "This account already has its own groups, so it can't be combined with another. Nothing was changed.";
    case 'ACCOUNT_CHANGED':
      return 'This phone is signed in to a different account now. Nothing was changed.';
    case 'EMAIL_IN_USE':
      return 'That email already signs in to a different account. Nothing was changed.';
    case 'EMAIL_CODE_INVALID':
      return "That code isn't valid or has expired. Request a new one.";
    case 'EMAIL_ALREADY_ENROLLED':
      return 'This account already signs in with an email address.';
    case 'SIGN_IN_REQUIRED':
      return 'Creating or joining a group needs email sign-in. Add it in Settings, under Account and recovery. Your existing groups keep working.';
    case 'USE_EMAIL_SIGN_IN':
      return 'Codes are no longer used for this account. Sign in with email instead; if you have not added email sign-in yet, add it first in Settings, under Account and recovery.';
  }
}
