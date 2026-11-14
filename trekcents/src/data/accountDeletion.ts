// Account deletion that survives the app being killed or the answer being lost (hardening step 4). The intent is journaled
// ('deleting', ./wipe) before the server is asked; each outcome then finishes or drops it:
//   deleted     the server deleted it, or says this phone's credential is no longer accepted (AUTH_REQUIRED: a deletion
//               whose answer was lost looks exactly like this). The journal becomes a 'reset' switch, which erases the
//               phone here or at the next launch.
//   ownerless   nothing deleted; the person must confirm the named groups first. Journal dropped.
//   refused     nothing deleted (balance not zero, …). Journal dropped.
//   unsure      no answer (offline, server error, cancelled): the server may or may not have deleted it. Journal kept;
//               DeletionPendingGate asks again or lets the person keep the account.
import type { CloudResult } from './session';
import type { SqlDb } from './sql';
import type { CommandErrorCode } from '../domain/commandErrors';
import { beginDeletion, beginSwitch, dropDeletion } from './wipe';

// `unsettled`: the server refused because money is still open in these groups (nothing was deleted).
export type DeleteAccountCall = (ownerlessGroupIds?: string[]) =>
  Promise<CloudResult<{ ownerless: { groupId: string; name: string }[] | null; unsettled?: { groupId: string; name: string }[] }>>;

export type DeletionStep =
  | { kind: 'deleted' }
  | { kind: 'ownerless'; groups: { groupId: string; name: string }[] }
  | { kind: 'refused'; code: CommandErrorCode; groups?: { groupId: string; name: string }[] }
  | { kind: 'unsure' };

// No answer the server is known to have acted on: the deletion may have happened. (A server error has no command code:
// toCommandErrorCode rethrows it, so it lands in the catch below.)
const UNSURE: ReadonlySet<CommandErrorCode> = new Set<CommandErrorCode>(['OFFLINE', 'SERVICE_BUSY', 'RATE_LIMITED']);

export async function requestDeletion(db: SqlDb, uid: string | null, deleteAccount: DeleteAccountCall, ownerlessGroupIds: string[] = []): Promise<DeletionStep> {
  await beginDeletion(db, uid, ownerlessGroupIds);
  let r: Awaited<ReturnType<DeleteAccountCall>>;
  try {
    r = await deleteAccount(ownerlessGroupIds);
  } catch {
    return { kind: 'unsure' }; // an unclassified failure (cancelled, malformed answer)
  }
  if (r.ok && r.value.unsettled?.length) {
    await dropDeletion(db);
    return { kind: 'refused', code: 'BALANCE_NOT_ZERO', groups: r.value.unsettled };
  }
  if ((r.ok && !r.value.ownerless) || (!r.ok && r.code === 'AUTH_REQUIRED')) {
    // Never ask again: from here on only the local erase is left, journaled as a reset. The server has deleted it, so a
    // storage failure here must not hide that: the caller's erase (resetPhoneIdentity) journals the reset again and shows
    // the erase gate if storage still fails, and a 'deleting' journal left behind is finished by AUTH_REQUIRED next time.
    try {
      await beginSwitch(db, 'reset', uid);
      await dropDeletion(db);
    } catch { /* fail closed as above */ }
    return { kind: 'deleted' };
  }
  if (!r.ok && UNSURE.has(r.code)) return { kind: 'unsure' };
  await dropDeletion(db);
  return r.ok ? { kind: 'ownerless', groups: r.value.ownerless! } : { kind: 'refused', code: r.code };
}
