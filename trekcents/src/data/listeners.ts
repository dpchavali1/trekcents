// Read path (spec 6.1, ADR-001): Firestore listeners copy server state into
// SQLite; the UI only ever reads SQLite. Group listing is denied by the
// rules, so "my groups" is a collection-group query on the user's own
// access docs, which stays readable after a revocation (AT-025).
import {
  collection,
  collectionGroup,
  doc,
  onSnapshot,
  query,
  where,
  type DocumentData,
  type Firestore,
  type FirestoreError,
  type Unsubscribe,
} from 'firebase/firestore';
import type { CategoryDoc, CategoryOverrideDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc, Role } from '../domain/schema';
import { V2_GROUPS } from '../domain/schema';

// Structural so both Firestore errors and the Worker's `{code, details}` errors fit.
export interface ListenerError { code?: string; message?: string }

export interface ListenerSink {
  membership(groupId: string, role: Role, revoked: boolean): Promise<void>;
  // Live member count from the server (Worker only); a rise means someone joined.
  members?(groupId: string, count: number): Promise<void>;
  // Groups to follow after the memberships above were stored.
  activeGroupIds(): Promise<string[]>;
  group(groupId: string, doc: GroupDoc): Promise<void>;
  participant(groupId: string, doc: ParticipantDoc): Promise<void>;
  category(groupId: string, doc: CategoryDoc): Promise<void>;
  categoryOverride(groupId: string, doc: CategoryOverrideDoc): Promise<void>;
  expense(doc: ExpenseDoc): Promise<void>;
  receipt(groupId: string, doc: ReceiptDoc): Promise<void>;
  receiptRemoved(groupId: string, receiptId: string): Promise<void>;
  // Called after each applied snapshot so screens re-read SQLite.
  changed(): void;
  error(where: string, e: ListenerError): void;
}

// Firestore Timestamps become epoch millis, matching the callables' `wire()`.
export function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    const o = v as { toMillis?: () => number };
    if (typeof o.toMillis === 'function') return o.toMillis();
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, plain(x)]));
  }
  return v;
}

const asDoc = <T>(d: DocumentData) => plain(d) as T;

export interface Listeners {
  stop: Unsubscribe;
  // After a create/join on this phone: follow the group before the access
  // listener catches up; after "Remove from this phone": stop following it.
  refresh(): void;
}

export function startListeners(fs: Firestore, uid: string, sink: ListenerSink): Listeners {
  // Snapshots apply one at a time, in arrival order: an older revision
  // can't race a newer one into SQLite (the upserts also guard on revision).
  let queue: Promise<void> = Promise.resolve();
  const apply = (where: string, work: () => Promise<void>) => {
    queue = queue
      .then(work)
      .then(() => sink.changed())
      .catch((e: FirestoreError) => sink.error(where, e));
  };

  const followed = new Map<string, Unsubscribe[]>();
  let stopped = false;

  function follow(groupId: string): Unsubscribe[] {
    const g = doc(fs, V2_GROUPS, groupId);
    const sub = (name: string) => collection(fs, V2_GROUPS, groupId, name);
    // A listener that loses access stops; the access listener says why.
    const failed = (what: string) => (e: FirestoreError) => sink.error(`${what}:${groupId}`, e);
    return [
      onSnapshot(
        g,
        (s) => {
          if (s.exists()) apply('group', () => sink.group(groupId, asDoc<GroupDoc>(s.data())));
        },
        failed('group'),
      ),
      onSnapshot(
        sub('participants'),
        (s) =>
          apply('participants', async () => {
            for (const c of s.docChanges()) {
              if (c.type !== 'removed') await sink.participant(groupId, asDoc<ParticipantDoc>(c.doc.data()));
            }
          }),
        failed('participants'),
      ),
      onSnapshot(sub('categories'), (s) => apply('categories', async () => {
        for (const c of s.docChanges()) if (c.type !== 'removed') await sink.category(groupId, asDoc<CategoryDoc>(c.doc.data()));
      }), failed('categories')),
      onSnapshot(sub('categoryOverrides'), (s) => apply('categoryOverrides', async () => {
        for (const c of s.docChanges()) if (c.type !== 'removed') await sink.categoryOverride(groupId, asDoc<CategoryOverrideDoc>(c.doc.data()));
      }), failed('categoryOverrides')),
      onSnapshot(
        sub('expenses'),
        (s) =>
          apply('expenses', async () => {
            // Deletes are tombstones (deletedAt), never removed docs.
            for (const c of s.docChanges()) {
              if (c.type !== 'removed') await sink.expense(asDoc<ExpenseDoc>(c.doc.data()));
            }
          }),
        failed('expenses'),
      ),
      onSnapshot(
        sub('receipts'),
        (s) =>
          apply('receipts', async () => {
            for (const c of s.docChanges()) {
              if (c.type === 'removed') await sink.receiptRemoved(groupId, c.doc.id);
              else await sink.receipt(groupId, asDoc<ReceiptDoc>(c.doc.data()));
            }
          }),
        failed('receipts'),
      ),
    ];
  }

  async function reconcile() {
    if (stopped) return;
    const want = new Set(await sink.activeGroupIds());
    for (const [id, subs] of followed) {
      if (!want.has(id)) {
        subs.forEach((u) => u());
        followed.delete(id);
      }
    }
    for (const id of want) if (!followed.has(id)) followed.set(id, follow(id));
  }

  const mine = onSnapshot(
    query(collectionGroup(fs, 'access'), where('uid', '==', uid)),
    (s) =>
      apply('access', async () => {
        for (const c of s.docChanges()) {
          const groupId = c.doc.ref.parent.parent?.id;
          if (!groupId || c.type === 'removed') continue;
          const a = c.doc.data();
          await sink.membership(groupId, a.role as Role, a.revokedAt != null);
        }
        await reconcile();
      }),
    (e) => sink.error('access', e),
  );

  return {
    stop() {
      stopped = true;
      mine();
      for (const subs of followed.values()) subs.forEach((u) => u());
      followed.clear();
    },
    refresh: () => apply('refresh', reconcile),
  };
}
