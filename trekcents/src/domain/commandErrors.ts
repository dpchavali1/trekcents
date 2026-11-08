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

export interface CommandErrorDetails {
  code: CommandErrorCode;
  server?: { revision: number; doc: unknown };
  date?: string;
  balanceMinor?: number; // BALANCE_NOT_ZERO: the person's balance (positive: owed to them)
  requestId?: string; // PENDING_REQUESTS: the request in the way
  participantIds?: string[]; // UNLINKED_CONSENT_REQUIRED: the people with no account to ask
  groups?: { groupId: string; name: string }[]; // OWNERLESS_CONFIRMATION_REQUIRED: the groups that would be left with no owner
}

export function isCommandErrorCode(v: unknown): v is CommandErrorCode {
  return typeof v === 'string' && (CODES as readonly string[]).includes(v);
}
