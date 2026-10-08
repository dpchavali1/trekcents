// Authorization for every V2 command. The Admin SDK bypasses Security Rules,
// so each callable must call requireAccess before reading or writing group
// data (spec 3.5, 7.2). Rules in firestore.rules enforce the same model for reads.
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { HttpsError, type FunctionsErrorCode } from 'firebase-functions/https';
import type { CommandErrorCode, CommandErrorDetails } from '../../src/domain/commandErrors';
import { V2_GROUPS, type AccessDoc, type Role } from '../../src/domain/schema';

export function commandError(
  status: FunctionsErrorCode,
  code: CommandErrorCode,
  message: string,
  extra: Omit<CommandErrorDetails, 'code'> = {},
): HttpsError {
  const details: CommandErrorDetails = { code, ...extra };
  return new HttpsError(status, message, details);
}

// Who may do what (spec 3.5). Commands pick one of these, not ad-hoc lists.
export const READ: readonly Role[] = ['owner', 'editor', 'viewer'];
export const WRITE: readonly Role[] = ['owner', 'editor'];
export const OWNER: readonly Role[] = ['owner'];

export function requireUid(auth: { uid: string } | undefined): string {
  if (!auth?.uid) throw commandError('unauthenticated', 'AUTH_REQUIRED', 'Sign-in required.');
  return auth.uid;
}

// Pass `tx` when the command writes, so the access check and the write
// are in one transaction and a revocation can't slip in between.
export async function requireAccess(
  db: Firestore,
  auth: { uid: string } | undefined,
  groupId: string,
  allowed: readonly Role[],
  tx?: Transaction,
): Promise<AccessDoc> {
  const uid = requireUid(auth);
  if (typeof groupId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(groupId)) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Bad group id.');
  }
  const ref = db.doc(`${V2_GROUPS}/${groupId}/access/${uid}`);
  const snap = tx ? await tx.get(ref) : await ref.get();
  // Same answer for "no such group" and "not a member": no enumeration.
  if (!snap.exists) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const access = snap.data() as AccessDoc;
  if (access.revokedAt != null) {
    throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
  }
  if (!allowed.includes(access.role)) {
    throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Your role cannot do this.');
  }
  return access;
}
