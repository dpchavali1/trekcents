// Stable error codes shared by the app and Cloud Functions (spec 7.2:
// "return stable typed error codes"). Functions put the code in
// HttpsError.details.code; the app maps codes to copy, never server text.
const CODES = [
  'OFFLINE', // client-side only: no network for a cloud-only action
  'AUTH_REQUIRED', // no signed-in user (or sign-in failed)
  'SERVICE_BUSY', // client-side only: the token refresh was rate-limited, so the app waits before trying again
  'NOT_CONFIGURED', // this build has no Firebase project for the env
  'ACCESS_DENIED', // no access doc, or group does not exist (indistinguishable)
  'ACCESS_REVOKED', // caller's access doc has revokedAt
  'ROLE_FORBIDDEN', // caller's role can't perform this action
  'INVALID_ARGUMENT',
  'CATEGORY_DUPLICATE',
  'CATEGORY_ARCHIVED',
  'CONFLICT', // stale expectedRevision; details.server has the current version
  'OPERATION_REUSED', // same operationId sent with a different request
  'PAYER_BEFORE_JOIN', // details.date: the blocking expense date (AT-007), or the payer's first eligible date
  'EXPENSE_DELETED', // edit of a tombstoned expense; details.server has it (spec 6.3)
  'LIMIT_REACHED', // per-group quota, e.g. participant count
  'RATE_LIMITED',
  'INVITE_INVALID', // unknown, expired, revoked or used up: one answer, nothing leaked
  'RECEIPT_UNAVAILABLE', // no such receipt for this expense, or not READY yet
  'PARTICIPANT_CLAIMED', // "This is me" on a person another live member already is
  'LINK_CODE_INVALID', // web account linking: unknown, expired or already used code
  'ALREADY_LINKED', // web account linking: this phone already has a web account
  'RECOVERY_CODE_INVALID', // account recovery: unknown, expired or already used code
  'BALANCE_NOT_ZERO', // leaving or removal needs a zero balance; details.balanceMinor says how far off
  'PENDING_REQUESTS', // the person still has an open change request
  'APPROVAL_REQUIRED', // this group needs everyone affected to agree; use v2RequestExpenseChange / v2RequestParticipantChange
  'OWNER_MUST_TRANSFER', // the only owner can't leave or delete their account until someone else owns the group
  'GROUP_HAS_MEMBERS', // v2DeleteGroup only deletes a group the owner is alone in
  'REQUEST_CLOSED', // the change request was already approved, rejected, cancelled or expired
  'REQUEST_STALE', // what an approval request affects changed since it was proposed; ask again
  'NOT_ELIGIBLE', // not allowed to answer or start this request
  'TOO_EARLY', // an owner can confirm a payment for its receiver only once the receiver has had two days to answer
  'NO_RECIPIENT', // settlement request: that person is not using MoniSplit on their own phone, so there is nobody to notify
  'PARTICIPANT_HAS_HISTORY', // an owner can only say "this is me" for a person with no expenses or repayments yet
  'CLAIM_APPROVAL_REQUIRED', // claim approval can't be switched off: every "this is me" by a member needs an owner's approval
  'UNLINKED_CONSENT_REQUIRED', // someone who must agree has no account in the group, and nobody (not even an owner) may agree for them; details.participantIds
  'RECEIVER_LEFT', // a repayment's receiver has left the group, so nobody can confirm adding, changing, removing or restoring it; details.participantIds
  'OWNERLESS_CONFIRMATION_REQUIRED', // account deletion: the last owner of these groups must hand them over or confirm they go on with no owner; details.groups
  'GROUP_OWNERLESS', // the group has no owner (its last owner deleted their account), and nobody can take it over
  'IDENTITY_IN_USE', // recovery or web linking: the account that would be replaced already has groups or history; accounts are never merged
  'EMAIL_IN_USE', // adding email sign-in: that address already signs in to a different account; neither account changed
  'EMAIL_ALREADY_ENROLLED', // adding email sign-in: this account already has one; changing it is a separate operation
  'EMAIL_CODE_INVALID', // adding email sign-in: wrong, expired or used code. Not AUTH_REQUIRED: the caller's session is still valid
  'SIGN_IN_REQUIRED', // creating or joining a group: this account has no sign-in method (device-only); add one first. Existing groups keep working
  'USE_EMAIL_SIGN_IN', // recovery or web-link code: the account signs in with email, so use that on the new phone or the web; codes are retired once sign-in is required
  'ACCOUNT_CHANGED', // the request named a different account than its credential (a stale tab after a sign-in elsewhere, or a write queued before an account switch); never retried as the new account
] as const;

export type CommandErrorCode = (typeof CODES)[number];

// Why a broad code was returned, when the code alone would leave the user guessing. Sent in details.reason; the app
// maps each to its own message and next step, and falls back to the code's text for reasons it doesn't know
// (an older app talking to a newer worker). Never show server message text instead.
const REASONS = [
  'CHANGES_SAVED_COSTS', // leaving or removing someone would change how saved expenses are split
  'OWNER_NOT_REMOVABLE', // owners can leave, but nobody can remove them
  'ONLY_OWNER_REMOVES_PEOPLE', // removing a person from the group is owner-only
  'HAS_ACCOUNT_USE_REMOVE', // a person who joined with an account is removed with "Remove from group"
  'NOTHING_TO_RESOLVE', // the balance is already zero
  'NOT_YOURS_TO_ANSWER', // the request doesn't wait on this user's vote
  'ONLY_REQUESTER_CANCELS', // only who asked (or an owner) can cancel a request
  'OWNER_CONFIRMS_FOR_OTHERS', // only an owner can confirm a payment for its receiver
  'ONLY_PAYMENTS_FOR_OTHERS', // only payments can be confirmed for someone else
  'OWN_PAYMENT', // nobody confirms a payment they sent themselves
  'ANSWER_YOURSELF', // the owner has their own vote on this request
  'PICK_ANOTHER_MEMBER', // ownership handover: that person isn't a member any more, or is the caller
  'ALREADY_OWNER', // ownership handover or takeover: they are already an owner
  'TRANSFER_WAITING', // an ownership handover is already waiting for an answer
  'TAKEOVER_WAITING', // an ownership takeover request is already open
  'CHANGE_ALREADY_REQUESTED', // an approval request for this expense or person is already open
  'OWNER_ACTIVE_RECENTLY', // takeover: an owner used the app in the last two weeks
  'NOT_LONGEST_MEMBER', // takeover: the longest-standing member goes first
  'OWN_PAYMENT_REQUEST_ONLY', // payment requests can only ask for money owed to you
  'OPEN_PAYMENT_REQUEST_LIMIT', // too many payment requests open in this group
  'PARTICIPANT_LIMIT', // the group has the most people allowed
  'CATEGORY_LIMIT', // the group has the most custom categories allowed
  'RECURRING_LIMIT', // the group has the most recurring expenses allowed
  'INVITE_ROLE_TOO_HIGH', // an invite can't give more than the inviter's own role
  'OWNER_INVITES_FOR_PERSON', // only an owner can invite someone as a specific person
  'ONLY_OWNER_OR_CREATOR_REVOKES', // invite or view-only link: only an owner or who made it can turn it off
  'VIEWER_CANNOT_CLAIM', // view-only members can't say which person they are
  'ONLY_THAT_MEMBER_ACCEPTS', // a "this is you" proposal is accepted by that member, not an owner
  'NO_CLAIM_WAITING', // the "this is me" request was already answered
  'BEFORE_GROUP_START', // the join date is before the group starts
  'HUMAN_CHECK_NEEDED', // sign-in code request without the Cloudflare human check
  'HUMAN_CHECK_FAILED', // the human check was rejected or expired
  'NOT_CONFIRMED', // client-side only: the request may have reached the server, but no answer came back (timeout, dropped connection)
] as const;

export type ErrorReason = (typeof REASONS)[number];

export function isErrorReason(v: unknown): v is ErrorReason {
  return typeof v === 'string' && (REASONS as readonly string[]).includes(v);
}
export const ERROR_REASONS: readonly ErrorReason[] = REASONS;

export interface CommandErrorDetails {
  code: CommandErrorCode;
  reason?: ErrorReason; // the specific cause behind a broad code (see REASONS)
  server?: { revision: number; doc: unknown };
  date?: string;
  balanceMinor?: number; // BALANCE_NOT_ZERO: the person's balance (positive: owed to them)
  requestId?: string; // PENDING_REQUESTS: the request in the way
  participantIds?: string[]; // UNLINKED_CONSENT_REQUIRED: the people with no account to ask
  groups?: { groupId: string; name: string }[]; // OWNERLESS_CONFIRMATION_REQUIRED: groups left with no owner; BALANCE_NOT_ZERO on account deletion: groups with money open
}

export function isCommandErrorCode(v: unknown): v is CommandErrorCode {
  return typeof v === 'string' && (CODES as readonly string[]).includes(v);
}
