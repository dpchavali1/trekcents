// Stable error codes shared by the app and Cloud Functions (spec 7.2:
// "return stable typed error codes"). Functions put the code in
// HttpsError.details.code; the app maps codes to copy, never server text.
export type CommandErrorCode =
  | 'OFFLINE' // client-side only: no network for a cloud-only action
  | 'AUTH_REQUIRED' // no signed-in user (or sign-in failed)
  | 'NOT_CONFIGURED' // this build has no Firebase project for the env
  | 'ACCESS_DENIED' // no access doc, or group does not exist (indistinguishable)
  | 'ACCESS_REVOKED' // caller's access doc has revokedAt
  | 'ROLE_FORBIDDEN' // caller's role can't perform this action
  | 'INVALID_ARGUMENT';

export interface CommandErrorDetails {
  code: CommandErrorCode;
}

export function isCommandErrorCode(v: unknown): v is CommandErrorCode {
  return (
    typeof v === 'string' &&
    [
      'OFFLINE',
      'AUTH_REQUIRED',
      'NOT_CONFIGURED',
      'ACCESS_DENIED',
      'ACCESS_REVOKED',
      'ROLE_FORBIDDEN',
      'INVALID_ARGUMENT',
    ].includes(v)
  );
}
