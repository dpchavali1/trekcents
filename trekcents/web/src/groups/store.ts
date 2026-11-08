import type { CategoryDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc, RecurringDoc } from '../../../src/domain/schema';
import { FEED_PAGE_LIMIT, type FeedItem, type FeedPage } from '../../../src/domain/apiContract';
import { request } from '../auth/api';

/**
 * LOADING: nothing yet. ERROR: initial read failed. PARTIAL: hydration not finished (totals must not be shown).
 * COMPLETE: every page up to hasMore=false applied. REFRESHING: complete once, re-reading from 0.
 * OFFLINE_STALE: complete once, latest poll failed. REVOKED: server said 403, data dropped.
 */
export type Completeness = 'LOADING' | 'ERROR' | 'PARTIAL' | 'COMPLETE' | 'REFRESHING' | 'OFFLINE_STALE' | 'REVOKED';

export interface GroupSnapshot {
  status: Completeness;
  group: GroupDoc | null;
  participants: ParticipantDoc[];
  expenses: ExpenseDoc[]; // live and tombstoned; callers filter
  categories: CategoryDoc[];
  receipts: ReceiptDoc[]; // metadata only; bytes are fetched on demand
  recurring: RecurringDoc[]; // templates, including removed ones (archivedAt); only read behind recurringExpenses
  /** When the data was last fully loaded (ms since epoch); null until then. Still set while OFFLINE_STALE. */
  completedAt: number | null;
}

export type FetchPage = (groupId: string, since: number, limit: number, signal?: AbortSignal) => Promise<FeedPage>;
export const fetchPage: FetchPage = (groupId, since, limit, signal) =>
  request<FeedPage>('GET', `/v1/groups/${encodeURIComponent(groupId)}/changes?since=${since}&limit=${limit}`, undefined, signal);

interface Rev { revision: number }
// An older revision never replaces a newer one, so a replayed page is harmless.
function put<T extends Rev>(m: Map<string, T>, id: string, doc: T) {
  const prev = m.get(id);
  if (!prev || doc.revision >= prev.revision) m.set(id, doc);
}

export class GroupStore {
  private cursor = 0;
  private group: GroupDoc | null = null;
  private participants = new Map<string, ParticipantDoc>();
  private expenses = new Map<string, ExpenseDoc>();
  private categories = new Map<string, CategoryDoc>();
  private receipts = new Map<string, ReceiptDoc>();
  private recurring = new Map<string, RecurringDoc>();
  private status: Completeness = 'LOADING';
  private everComplete = false;
  private completedAt: number | null = null;
  private running: Promise<void> | null = null;
  private disposed = false;
  private readonly abort = new AbortController();
  private listeners = new Set<() => void>();
  private snap: GroupSnapshot;

  constructor(readonly groupId: string, private readonly fetch: FetchPage = fetchPage) { this.snap = this.build(); }

  getSnapshot = () => this.snap;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };

  dispose() {
    this.disposed = true; this.abort.abort(); this.reset(); this.everComplete = false; this.completedAt = null; this.status = 'LOADING';
    this.publish(); this.listeners.clear();
  }

  private build(): GroupSnapshot {
    return {
      status: this.status, group: this.group, participants: [...this.participants.values()],
      expenses: [...this.expenses.values()], categories: [...this.categories.values()], receipts: [...this.receipts.values()], recurring: [...this.recurring.values()], completedAt: this.completedAt,
    };
  }
  private publish() { this.snap = this.build(); this.listeners.forEach((fn) => fn()); }

  private apply(i: FeedItem) {
    switch (i.entityType) {
      case 'group': this.group = i.doc as GroupDoc; break;
      case 'participant': { const d = i.doc as ParticipantDoc; put(this.participants, d.participantId, d); break; }
      case 'expense': { const d = i.doc as ExpenseDoc; put(this.expenses, d.expenseId, d); break; }
      case 'category': { const d = i.doc as CategoryDoc; put(this.categories, d.categoryId, d); break; }
      case 'recurring': { const d = i.doc as RecurringDoc; put(this.recurring, d.recurringId, d); break; }
      case 'receipt': {
        // A purged receipt arrives as a removal; otherwise keep the newest revision.
        if (i.removed) { if (i.id) this.receipts.delete(i.id); }
        else { const d = i.doc as ReceiptDoc; put(this.receipts, d.receiptId, d); }
        break;
      }
      default: break; // overrides and newer entities are not needed to read a group
    }
  }

  private reset() {
    this.cursor = 0; this.group = null;
    this.participants.clear(); this.expenses.clear(); this.categories.clear(); this.receipts.clear(); this.recurring.clear();
  }

  /** Loop pages from the cursor until hasMore=false. Returns false if the cursor misbehaved. */
  private async drain(): Promise<boolean> {
    for (;;) {
      const since = this.cursor;
      const page = await this.fetch(this.groupId, since, FEED_PAGE_LIMIT, this.abort.signal);
      if (this.disposed) return false;
      if (page.nextSeq < since) return false; // cursor went backwards: the server's sequence is not ours
      for (const i of page.items) this.apply(i);
      this.cursor = page.nextSeq;
      if (!page.hasMore) return true;
      if (page.nextSeq === since) return false; // asked for more but made no progress
      if (this.status === 'LOADING') this.status = 'PARTIAL';
      this.publish();
    }
  }

  /** One sync cycle: hydrate from 0 the first time, then read from the cursor. Calls are coalesced. */
  sync(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return (this.running ??= this.run().finally(() => { this.running = null; }));
  }

  private async run() {
    try {
      const complete = await this.drain();
      if (this.disposed) return;
      if (!complete) await this.rehydrate();
      if (this.disposed) return;
      this.status = 'COMPLETE'; this.everComplete = true; this.completedAt = Date.now();
    } catch (e) {
      if (this.disposed) return;
      if ((e as { status?: number } | null)?.status === 403) { this.reset(); this.status = 'REVOKED'; this.everComplete = false; this.completedAt = null; }
      else {
        this.status = this.everComplete ? 'OFFLINE_STALE' : this.group ? 'PARTIAL' : 'ERROR';
        this.publish();
        throw e;
      }
    }
    this.publish();
  }

  private async rehydrate() {
    // Keep what is on screen but mark it, then rebuild from scratch; a second bad cursor is a real error.
    this.status = this.everComplete ? 'REFRESHING' : 'PARTIAL';
    this.publish();
    this.reset();
    this.everComplete = false;
    if (!(await this.drain())) throw { status: 0, code: 'BAD_CURSOR' };
  }
}

// One store per signed-in uid and group, in memory only (no group cache on disk in V1).
const stores = new Map<string, GroupStore>();
export function getStore(uid: string, groupId: string, fetch?: FetchPage): GroupStore {
  const key = `${uid}:${groupId}`;
  let s = stores.get(key);
  if (!s) { s = new GroupStore(groupId, fetch); stores.set(key, s); }
  return s;
}
export const clearStores = () => { stores.forEach((s) => s.dispose()); stores.clear(); };
