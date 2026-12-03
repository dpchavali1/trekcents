// Cloud-only actions (create/join a group, spec 3.1) need network and a
// signed-in user. This wrapper reports success only when the server call
// resolves, never on a timeout or a queued write (AT-037). Firebase-free
// so it can be unit tested; device wiring is in ./cloud.
import type { CommandErrorCode, ErrorReason } from '../domain/commandErrors';
import { isCommandErrorCode, isErrorReason } from '../domain/commandErrors';

// `reason` (when the server sent one) says which of several causes behind `code` it was; pass both to cloudErrorMessage.
export type CloudResult<T> = { ok: true; value: T } | { ok: false; code: CommandErrorCode; reason?: ErrorReason };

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

// Of those, the ones that can happen after the request was sent: the change may have been saved, so "nothing changed" isn't known.
const UNCONFIRMED_CODES = new Set(['network-error', 'timeout', 'functions/deadline-exceeded', 'deadline-exceeded']);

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

// The specific reason the server gave, if it is one this app knows.
export function toErrorReason(e: unknown): ErrorReason | undefined {
  const err = e as { code?: unknown; details?: { reason?: unknown } } | null;
  const reason = err?.details?.reason;
  if (isErrorReason(reason)) return reason;
  return typeof err?.code === 'string' && UNCONFIRMED_CODES.has(err.code) ? 'NOT_CONFIRMED' : undefined;
}

function failure(e: unknown): { ok: false; code: CommandErrorCode; reason?: ErrorReason } {
  const code = toCommandErrorCode(e);
  const reason = toErrorReason(e);
  return reason ? { ok: false, code, reason } : { ok: false, code };
}

export async function ensureSession(deps: SessionDeps | null): Promise<CloudResult<string>> {
  if (!deps) return { ok: false, code: 'NOT_CONFIGURED' };
  const uid = await deps.currentUid();
  if (uid) return { ok: true, value: uid };
  try {
    return { ok: true, value: await deps.signInAnonymously() };
  } catch (e) {
    return failure(e);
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
    return failure(e);
  }
}

// What went wrong and what the user can do next, for each specific reason. English keys; errorMessage() translates.
export function reasonMessage(reason: ErrorReason): string {
  switch (reason) {
    case 'CHANGES_SAVED_COSTS':
      return 'This would change how some saved expenses are split. An owner can edit the expenses dated after they last took part, then try again.';
    case 'OWNER_NOT_REMOVABLE':
      return "Owners can't be removed. An owner can leave the group themselves.";
    case 'ONLY_OWNER_REMOVES_PEOPLE':
      return 'Only an owner can remove people from the group. Ask an owner to do it.';
    case 'HAS_ACCOUNT_USE_REMOVE':
      return 'This person has joined with their own account. Use "Remove from group" in People instead.';
    case 'NOTHING_TO_RESOLVE':
      return 'This balance is already settled, so there is nothing to clear.';
    case 'NOT_YOURS_TO_ANSWER':
      return "This request isn't waiting for your answer.";
    case 'ONLY_REQUESTER_CANCELS':
      return 'Only the person who asked, or an owner, can cancel this request.';
    case 'OWNER_CONFIRMS_FOR_OTHERS':
      return 'Only an owner can confirm a payment for someone else.';
    case 'ONLY_PAYMENTS_FOR_OTHERS':
      return 'Only a payment can be confirmed for someone else.';
    case 'OWN_PAYMENT':
      return "You can't confirm a payment you sent. The person who received it confirms it.";
    case 'ANSWER_YOURSELF':
      return 'This request is also waiting for your own answer. Approve or reject it under Requests.';
    case 'PICK_ANOTHER_MEMBER':
      return "That person isn't in the group any more. Choose someone else.";
    case 'ALREADY_OWNER':
      return 'They are already an owner of this group.';
    case 'TRANSFER_WAITING':
      return 'You already asked someone to take over. Wait for their answer, or cancel that request under Requests first.';
    case 'TAKEOVER_WAITING':
      return 'A request to take over this group is already open. Follow it under Requests.';
    case 'CHANGE_ALREADY_REQUESTED':
      return 'A change to this is already waiting for approval. Follow it under Requests, or cancel it first.';
    case 'OWNER_ACTIVE_RECENTLY':
      return 'An owner used MoniSplit in the last two weeks. You can ask to take over once no owner has opened the app for two weeks.';
    case 'NOT_LONGEST_MEMBER':
      return 'The member who has been in the group longest gets the first chance to take over.';
    case 'OWN_PAYMENT_REQUEST_ONLY':
      return 'You can only ask for money that is owed to you.';
    case 'OPEN_PAYMENT_REQUEST_LIMIT':
      return 'This group has too many payment requests waiting. Wait for some to be paid, or dismiss old ones.';
    case 'PARTICIPANT_LIMIT':
      return 'This group has the most people allowed. Start a new group for more people.';
    case 'CATEGORY_LIMIT':
      return 'A group can have at most 30 custom categories. Archive one first.';
    case 'RECURRING_LIMIT':
      return 'This group has the most recurring expenses allowed. Stop one you no longer need first.';
    case 'INVITE_ROLE_TOO_HIGH':
      return "An invite can't give more access than you have. Choose a lower access level.";
    case 'OWNER_INVITES_FOR_PERSON':
      return 'Only an owner can invite someone as a specific person. Send a general invite instead.';
    case 'ONLY_OWNER_OR_CREATOR_REVOKES':
      return 'Only an owner or the person who made this link can turn it off.';
    case 'VIEWER_CANNOT_CLAIM':
      return "You can only view this group, so you can't pick which person you are. Ask an owner for edit access.";
    case 'ONLY_THAT_MEMBER_ACCEPTS':
      return 'Only that member can accept this. They will see it in the group.';
    case 'NO_CLAIM_WAITING':
      return 'This request was already answered.';
    case 'BEFORE_GROUP_START':
      return 'That date is before the group starts. Choose a later date.';
    case 'HUMAN_CHECK_NEEDED':
      return 'The security check was not finished. Try again and complete it when the page opens.';
    case 'HUMAN_CHECK_FAILED':
      return 'The security check did not pass. Try again.';
    case 'NOT_CONFIRMED':
      return "The connection dropped before MoniSplit answered, so this may or may not have been saved. Check whether the change shows before you try again.";
  }
}

// English for now; T11 moves these into i18n. A known `reason` gives the specific message; otherwise the code's own.
export function cloudErrorMessage(code: CommandErrorCode, reason?: ErrorReason): string {
  if (reason) return reasonMessage(reason);
  switch (code) {
    case 'OFFLINE':
      return "You're offline. This needs internet, and nothing was changed. Try again when you're connected. Your groups still work offline.";
    case 'AUTH_REQUIRED':
      return "We couldn't sign you in, so nothing was changed. Check your connection and try again.";
    case 'SERVICE_BUSY':
      return "Can't reach MoniSplit right now. Nothing was changed. Try again in a minute.";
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
