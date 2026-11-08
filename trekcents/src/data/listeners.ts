// Read path (spec 6.1, ADR-001): the poller (./poller) copies server state into SQLite through this sink;
// the UI only ever reads SQLite.
import type { RequestResolvedDoc } from '../domain/apiContract';
import type { CategoryDoc, CategoryOverrideDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc, RecurringDoc, Role } from '../domain/schema';

// Structural for the Worker's `{code, details}` errors fit.
export interface ListenerError { code?: string; message?: string }

export interface ListenerSink {
  membership(groupId: string, role: Role, revoked: boolean): Promise<void>;
  // Live member count from the server (Worker only); a rise means someone joined.
  members?(groupId: string, count: number): Promise<void>;
  // Groups to follow after the memberships above were stored.
  activeGroupIds(): Promise<string[]>;
  // A followed group missing from the server's complete list (hard-deleted there, not revoked): stop following it.
  goneFromServer?(groupId: string): Promise<void>;
  group(groupId: string, doc: GroupDoc): Promise<void>;
  participant(groupId: string, doc: ParticipantDoc): Promise<void>;
  category(groupId: string, doc: CategoryDoc): Promise<void>;
  categoryOverride(groupId: string, doc: CategoryOverrideDoc): Promise<void>;
  recurring?(groupId: string, doc: RecurringDoc): Promise<void>;
  expense(doc: ExpenseDoc): Promise<void>;
  receipt(groupId: string, doc: ReceiptDoc): Promise<void>;
  receiptRemoved(groupId: string, receiptId: string): Promise<void>;
  // A payment request closed without being applied (rejected, cancelled, expired, stale).
  requestResolved?(groupId: string, doc: RequestResolvedDoc): Promise<void>;
  // A completed incoming Worker feed has been fully applied to SQLite. Null means the membership list;
  // a group ID means that group's paginated changes feed. These are NOT outgoing upload acknowledgements.
  feedCompleted?(groupId: string | null, at: number): void;
  // A failed read never advances freshness. The last successful timestamp remains visible as stale.
  feedFailed?(groupId: string | null): void;
  // Called after each applied snapshot so screens re-read SQLite.
  changed(): void;
  error(where: string, e: ListenerError): void;
}

export interface Listeners {
  stop: () => void;
  // After a create/join on this phone: follow the group before the next poll;
  // after "Remove from this phone": stop following it.
  refresh(): void;
}
