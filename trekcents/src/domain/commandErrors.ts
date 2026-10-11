// Stable error codes shared by the app and Cloud Functions (spec 7.2:
// "return stable typed error codes"). Functions put the code in
// HttpsError.details.code; the app maps codes to copy, never server text.
const CODES = [
  'OFFLINE', // client-side only: no network for a cloud-only action
  'AUTH_REQUIRED', // no signed-in user (or sign-in failed)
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
] as const;

export type CommandErrorCode = (typeof CODES)[number];

export interface CommandErrorDetails {
  code: CommandErrorCode;
  server?: { revision: number; doc: unknown };
  date?: string;
}

export function isCommandErrorCode(v: unknown): v is CommandErrorCode {
  return typeof v === 'string' && (CODES as readonly string[]).includes(v);
}
