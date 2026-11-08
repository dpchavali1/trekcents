import type { SqlDb } from './sql';

// Every table that holds trip data. Keep in step with the migrations in db.ts. `profile` is not here: it says
// whose data this is and survives a wipe.
const TABLES = ['capture_drafts', 'sync_outbox', 'request_results', 'receipt_local', 'receipts', 'category_local', 'category_settings', 'recurring_local', 'recurring', 'participant_local',
  'expenses', 'participants', 'memberships', 'sync_state', 'groups'] as const;

// "Delete all data on this phone": every trip, queued change and cached record.
// Language and app-lock settings are kept. Receipt files are swept by the caller.
export async function wipeAllData(db: SqlDb): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const table of TABLES) await txn.runAsync(`DELETE FROM ${table}`, []);
  });
}

// One account per installation (identity isolation I9). The `profile` table records which account the local data
// belongs to ('account'; '' = nobody yet, anonymous drafts), an identity change in progress ('switch') and the
// push binding left to release ('push', see ./push). Secure
// storage, SQLite and the server can't commit together, so every change is journaled here first and finished or
// dropped on the next launch before anything renders. A mismatch is never resolved by showing the data.

// The phone's login credential in two secure-store slots: recovery stages the new one and only a finished switch
// commits it, after the old account's data is gone.
export interface Credentials {
  currentUid(): Promise<string | null>;
  stagedUid(): Promise<string | null>;
  commitStaged(): Promise<void>;
  // Clears both slots.
  forget(): Promise<void>;
}

export interface SwitchDeps {
  db: SqlDb;
  // null when no server is configured: the data then belongs to the fixed local uid.
  credentials: Credentials | null;
  // Receipt files and share state, which live outside SQLite. Throws SwitchCleanupError when the old account's private
  // records may survive: the switch then stops before committing, and its journal makes the next attempt retry.
  cleanup(): Promise<void>;
}

export class SwitchCleanupError extends Error {
  constructor(cause: unknown) {
    super('Could not erase the previous account’s data on this phone.', { cause });
    this.name = 'SwitchCleanupError';
  }
}

// 'signin' (email sign-in, ./emailAuth) stages a credential like 'recover', but keeps the local data when it already
// belongs to the signed-in account or to nobody (anonymous drafts, which that account takes over as on a first create).
export type SwitchKind = 'recover' | 'signin' | 'reset';
interface Journal { kind: SwitchKind; from: string | null }

const get = async (db: SqlDb, key: string) =>
  (await db.getFirstAsync<{ value: string }>('SELECT value FROM profile WHERE key = ?', [key]))?.value;
const put = (db: SqlDb, key: string, value: string) =>
  db.runAsync('INSERT INTO profile (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, value]);
const drop = (db: SqlDb, key: string) => db.runAsync('DELETE FROM profile WHERE key = ?', [key]);

// undefined: never recorded (installed before this table existed). null: no account yet.
async function owner(db: SqlDb): Promise<string | null | undefined> {
  const v = await get(db, 'account');
  return v === undefined ? undefined : v || null;
}
const setOwner = (db: SqlDb, uid: string | null) => put(db, 'account', uid ?? '');

// Account deletion asked of the server ('deleting'), written before the call: if the answer never arrives (app killed,
// connection lost) the server may already have deleted the account and every later call fails AUTH_REQUIRED, so the
// next launch must finish or drop the deletion instead of running as that account. Holds the confirmed ownerless
// group IDs so the retry asks exactly what the person confirmed, and the account that confirmed it: the journal survives
// an identity switch, and a retry sent as any other account would delete that account without its confirmation.
export interface PendingDeletion { uid: string; ownerlessGroupIds: string[] }
export async function beginDeletion(db: SqlDb, uid: string | null, ownerlessGroupIds: string[]): Promise<void> {
  await put(db, 'deleting', JSON.stringify({ uid: uid ?? '', ownerlessGroupIds } satisfies PendingDeletion));
}
// The pending deletion, only when `uid` is the account that asked for it. Any other journal (another account's, or one
// with no account recorded) is dropped: that deletion is never replayed.
export async function pendingDeletion(db: SqlDb, uid: string | null): Promise<PendingDeletion | null> {
  const raw = await get(db, 'deleting');
  if (raw === undefined) return null;
  const journal = JSON.parse(raw) as Partial<PendingDeletion>;
  if (uid && journal.uid === uid) return { uid, ownerlessGroupIds: journal.ownerlessGroupIds ?? [] };
  await drop(db, 'deleting');
  return null;
}
export async function dropDeletion(db: SqlDb): Promise<void> {
  await drop(db, 'deleting');
}

// Record the intent before touching the server or the credential. Holds no secrets.
export async function beginSwitch(db: SqlDb, kind: SwitchKind, from: string | null): Promise<void> {
  await put(db, 'switch', JSON.stringify({ kind, from } satisfies Journal));
}

// Completes a journaled switch, or drops it when it never reached the phone (a recovery whose answer never arrived
// leaves the original account intact). Each step is safe to repeat, so a crash anywhere is finished next launch.
export async function finishSwitch(deps: SwitchDeps): Promise<{ uid: string | null; switched: boolean }> {
  const { db, credentials } = deps;
  const raw = await get(db, 'switch');
  const current = async () => (await credentials?.currentUid()) ?? null;
  if (raw === undefined) return { uid: await current(), switched: false };
  const journal = JSON.parse(raw) as Journal;
  let next: string | null = null;
  if (journal.kind !== 'reset') {
    next = (await credentials?.stagedUid()) ?? null;
    if (!next) {
      await drop(db, 'switch');
      return { uid: await current(), switched: false };
    }
  }
  // The recorded owner, not the journal's `from`, says whose data this is (I9).
  const recorded = await owner(db);
  if (journal.kind !== 'signin' || recorded === undefined || (recorded !== null && recorded !== next)) {
    await wipeAllData(db);
    await deps.cleanup();
  }
  await setOwner(db, next);
  if (next) await credentials?.commitStaged();
  else await credentials?.forget();
  await drop(db, 'switch');
  return { uid: next, switched: true };
}

// Runs at launch before any private data renders. Returns the account to run as.
export async function reconcileProfile(deps: SwitchDeps, localUid: string | null): Promise<{ uid: string | null; wiped: boolean }> {
  const { db, credentials } = deps;
  const finished = await finishSwitch(deps);
  const uid = credentials ? finished.uid : localUid;
  const recorded = await owner(db);
  // An older install, or anonymous drafts the first sign-in takes over (normally recorded by claimProfile).
  if (recorded === undefined || (recorded === null && uid !== null)) {
    await setOwner(db, uid);
    return { uid, wiped: finished.switched };
  }
  if (recorded === uid) return { uid, wiped: finished.switched };
  // Another account's data and no journal to explain it (lost or replaced credential): it must not be shown.
  await wipeAllData(db);
  await deps.cleanup();
  await setOwner(db, uid);
  return { uid, wiped: true };
}

// reconcileProfile at launch, where a failed erase (SwitchCleanupError) must not fail boot: the app runs as no account
// with nothing private shown (ErasePendingGate) and the journal or owner mismatch still in place, so calling this again
// retries exactly the same step. Any other error still fails boot.
export async function launchProfile(deps: SwitchDeps, localUid: string | null): Promise<{ uid: string | null; eraseFailed: boolean }> {
  try {
    return { uid: (await reconcileProfile(deps, localUid)).uid, eraseFailed: false };
  } catch (e) {
    if (e instanceof SwitchCleanupError) return { uid: null, eraseFailed: true };
    throw e;
  }
}

// After a create/join signed this phone in: the data so far (anonymous drafts) becomes that account's.
export async function claimProfile(db: SqlDb, uid: string): Promise<void> {
  if (!(await owner(db))) await setOwner(db, uid);
}
