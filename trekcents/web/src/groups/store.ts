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
  /** When the data was last fully loaded (ms since epoch); null until then. Still set while OFFLINE_STALE. Refreshed only when
   * the snapshot is republished, so an unchanged poll leaves it alone; GroupStore.lastCompletedAt is the live value. */
  completedAt: number | null;
}

export type FetchPage = (groupId: string, since: number, limit: number, signal?: AbortSignal) => Promise<FeedPage>;
export const fetchPage: FetchPage = (groupId, since, limit, signal) =>
  request<FeedPage>('GET', `/v1/groups/${encodeURIComponent(groupId)}/changes?since=${since}&limit=${limit}`, undefined, signal);


interface Rev { revision: number }
// An older revision never replaces a newer one, so a replayed page is harmless. Returns whether anything changed.
function put<T extends Rev>(m: Map<string, T>, id: string, doc: T): boolean {
  const prev = m.get(id);
  if (prev && doc.revision < prev.revision) return false;
  m.set(id, doc);
  return true;
}

type Collection = 'group' | 'participants' | 'expenses' | 'categories' | 'receipts' | 'recurring';
const ALL: Collection[] = ['group', 'participants', 'expenses', 'categories', 'receipts', 'recurring'];

/** One coalesced sync cycle. It is cancelled only when every caller that joined it passed a signal and all aborted. */
interface Run { promise: Promise<void>; ctl: AbortController; holders: number; pinned: boolean; cleanup: (() => void)[] }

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
  private current: Run | null = null;
  private disposed = false;
  private listeners = new Set<() => void>();
  // Collections changed since the last publish; the others keep their array reference so memoized views stay put.
  private dirty = new Set<Collection>(ALL);
  private snap: GroupSnapshot;

  constructor(readonly groupId: string, private readonly fetch: FetchPage = fetchPage) { this.snap = this.build(); this.dirty.clear(); }

  getSnapshot = () => this.snap;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** Live last-successful-contact time. The snapshot's `completedAt` only moves when the snapshot itself is republished
   * (a change, or a status change such as going OFFLINE_STALE), so an empty poll does not invalidate financial views. */
  get lastCompletedAt() { return this.completedAt; }
  /** In use: someone is subscribed or a sync is in flight. Idle stores may be evicted by getStore. */
  get busy() { return this.listeners.size > 0 || this.current !== null; }

  dispose() {
    this.disposed = true; this.current?.ctl.abort(); this.reset(); this.everComplete = false; this.completedAt = null; this.status = 'LOADING';
    this.publish(); this.listeners.clear();
  }

  private build(): GroupSnapshot {
    const prev = this.snap as GroupSnapshot | undefined;
    const pick = <K extends Exclude<Collection, 'group'>>(k: K, m: Map<string, GroupSnapshot[K][number]>) =>
      (prev && !this.dirty.has(k) ? prev[k] : [...m.values()]) as GroupSnapshot[K];
    return {
      status: this.status, group: this.group,
      participants: pick('participants', this.participants), expenses: pick('expenses', this.expenses), categories: pick('categories', this.categories),
      receipts: pick('receipts', this.receipts), recurring: pick('recurring', this.recurring), completedAt: this.completedAt,
    };
  }
  /** Republishes only when data or status changed; an unchanged poll keeps the same snapshot and notifies no one. */
  private publish() {
    const s = this.snap;
    if (this.dirty.size === 0 && s.status === this.status) return;
    this.snap = this.build();
    this.dirty.clear();
    this.listeners.forEach((fn) => fn());
  }

  private apply(i: FeedItem) {
    switch (i.entityType) {
      case 'group': this.group = i.doc as GroupDoc; this.dirty.add('group'); break;
      case 'participant': { const d = i.doc as ParticipantDoc; if (put(this.participants, d.participantId, d)) this.dirty.add('participants'); break; }
      case 'expense': { const d = i.doc as ExpenseDoc; if (put(this.expenses, d.expenseId, d)) this.dirty.add('expenses'); break; }
      case 'category': { const d = i.doc as CategoryDoc; if (put(this.categories, d.categoryId, d)) this.dirty.add('categories'); break; }
      case 'recurring': { const d = i.doc as RecurringDoc; if (put(this.recurring, d.recurringId, d)) this.dirty.add('recurring'); break; }
      case 'receipt': {
        // A purged receipt arrives as a removal; otherwise keep the newest revision.
        if (i.removed) { if (i.id && this.receipts.delete(i.id)) this.dirty.add('receipts'); }
        else { const d = i.doc as ReceiptDoc; if (put(this.receipts, d.receiptId, d)) this.dirty.add('receipts'); }
        break;
      }
      default: break; // overrides and newer entities are not needed to read a group
    }
  }

  private reset() {
    this.cursor = 0; this.group = null;
    this.participants.clear(); this.expenses.clear(); this.categories.clear(); this.receipts.clear(); this.recurring.clear();
    ALL.forEach((k) => this.dirty.add(k));
  }

  /** Loop pages from the cursor until hasMore=false. Returns false if the cursor misbehaved. */
  private async drain(signal: AbortSignal): Promise<boolean> {
    for (;;) {
      const since = this.cursor;
      const page = await this.fetch(this.groupId, since, FEED_PAGE_LIMIT, signal);
      if (this.disposed) return false;
      if (signal.aborted) throw { status: 0, code: 'ABORTED' };
      if (page.nextSeq < since) return false; // cursor went backwards: the server's sequence is not ours
      for (const i of page.items) this.apply(i);
      this.cursor = page.nextSeq;
      if (!page.hasMore) return true;
      if (page.nextSeq === since) return false; // asked for more but made no progress
      if (this.status === 'LOADING') this.status = 'PARTIAL';
      this.publish();
    }
  }

  /** One sync cycle: hydrate from 0 the first time, then read from the cursor. Calls are coalesced. Passing `signal`
   * lets a caller cancel its downloads; a shared cycle stops only once every caller that joined it has cancelled. */
  sync(signal?: AbortSignal): Promise<void> {
    if (this.disposed) return Promise.resolve();
    let r = this.current;
    if (!r) {
      const run: Run = { ctl: new AbortController(), holders: 0, pinned: false, cleanup: [], promise: Promise.resolve() };
      run.promise = this.run(run.ctl.signal).finally(() => { run.cleanup.forEach((f) => f()); if (this.current === run) this.current = null; });
      this.current = r = run;
    }
    const run = r;
    if (!signal) run.pinned = true;
    else if (!signal.aborted) {
      run.holders++;
      const onAbort = () => { if (--run.holders === 0 && !run.pinned) run.ctl.abort(); };
      signal.addEventListener('abort', onAbort, { once: true });
      run.cleanup.push(() => signal.removeEventListener('abort', onAbort));
    } else if (run.holders === 0 && !run.pinned) run.ctl.abort();
    return run.promise;
  }

  private async run(signal: AbortSignal) {
    try {
      const complete = await this.drain(signal);
      if (this.disposed) return;
      if (!complete) await this.rehydrate(signal);
      if (this.disposed) return;
      this.status = 'COMPLETE'; this.everComplete = true; this.completedAt = Date.now();
    } catch (e) {
      if (this.disposed) return;
      if (signal.aborted) { this.publish(); throw e; } // cancelled by its callers: keep the status, show what arrived
      if ((e as { status?: number } | null)?.status === 403) { this.reset(); this.status = 'REVOKED'; this.everComplete = false; this.completedAt = null; }
      else {
        this.status = this.everComplete ? 'OFFLINE_STALE' : this.group ? 'PARTIAL' : 'ERROR';
        this.publish();
        throw e;
      }
    }
    this.publish();
  }

  private async rehydrate(signal: AbortSignal) {
    // Keep what is on screen but mark it, then rebuild from scratch; a second bad cursor is a real error.
    this.status = this.everComplete ? 'REFRESHING' : 'PARTIAL';
    this.publish();
    this.reset();
    this.everComplete = false;
    if (!(await this.drain(signal))) throw { status: 0, code: 'BAD_CURSOR' };
  }
}

/** Idle stores (no subscriber, no sync in flight) kept for quick revisits; older idle ones are forgotten. A forgotten store is
 * not disposed: a caller still holding it (My spending reading the snapshot it just synced) keeps working, and the data
 * is freed once nobody references it. Every holder is keyed by uid, so an account switch still drops it. */
export const MAX_IDLE_STORES = 8;

// One store per signed-in uid and group, in memory only (no group cache on disk in V1). Map order is recency of use.
const stores = new Map<string, GroupStore>();
export function getStore(uid: string, groupId: string, fetch?: FetchPage): GroupStore {
  const key = `${uid}:${groupId}`;
  let s = stores.get(key);
  if (s) stores.delete(key);
  else s = new GroupStore(groupId, fetch);
  stores.set(key, s);
  evictIdle();
  return s;
}
function evictIdle() {
  let idle = 0;
  for (const s of stores.values()) if (!s.busy) idle++;
  for (const [key, s] of stores) {
    if (idle <= MAX_IDLE_STORES) break;
    if (s.busy) continue;
    stores.delete(key); idle--;
  }
}
export const clearStores = () => { stores.forEach((s) => s.dispose()); stores.clear(); };
