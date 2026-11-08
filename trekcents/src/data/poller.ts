// Read path against the Cloudflare Worker (docs/CLOUDFLARE_PLAN.md 2.7): polls `/v1/me/groups` and each followed
// group's change feed, and feeds the same ListenerSink as the Firestore listeners. Applies are serial, cursors
// advance only after a page is fully applied, and nothing is requested while the app is inactive.
import type { CategoryDoc, CategoryOverrideDoc, ExpenseDoc, GroupDoc, ParticipantDoc, ReceiptDoc, RecurringDoc } from '../domain/schema';
import type { FeedItem, FeedPage, MyGroupRow, RequestResolvedDoc } from '../domain/apiContract';
import type { Listeners, ListenerSink } from './listeners';

export interface PollApi { get(path: string): Promise<unknown> }
export interface CursorStore {
  get(groupId: string): Promise<number>;
  set(groupId: string, seq: number): Promise<void>;
}
export interface PollTiming { focusedMs: number; idleMs: number }
export const DEFAULT_TIMING: PollTiming = { focusedMs: 5_000, idleMs: 30_000 };

export interface Poller extends Listeners {
  // Resolves after the current pass has finished, including a database write already started.
  settled(): Promise<void>;
  // Poll everything now (after the outbox acked a write, or AppState became active).
  poll(): void;
  // false while the app is backgrounded: cancels the timer and issues no requests.
  setActive(active: boolean): void;
  // The group screen being viewed polls fast; null (Home) polls every followed group at the idle rate.
  setFocus(groupId: string | null): void;
}

type Feed = FeedPage;
type MineRow = Omit<MyGroupRow, 'members'> & { members?: number };

// Transient failures: retry on the next tick without reporting.
const QUIET = new Set(['network-error', 'timeout', 'unavailable']);
const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;
// After a pass fails with a reported error (sign-in refused, server refusal), the next tick waits longer, doubling up
// to this cap, so a failure that won't clear by itself isn't retried every few seconds. A clean pass resets it.
export const MAX_BACKOFF_MS = 5 * 60_000;

export function startPoller(api: PollApi, sink: ListenerSink, cursors: CursorStore, timing: PollTiming = DEFAULT_TIMING, initialActive = true): Poller {
  let stopped = false, active = initialActive, focus: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false, again = false, lastFull = 0;
  let generation = 0;
  let failures = 0;
  const waiting = new Set<() => void>();
  const live = (current: number) => !stopped && active && current === generation;
  const seen = new Map<string, string>(); // membership as last stored, so an unchanged poll doesn't re-render

  const clear = () => { if (timer) clearTimeout(timer); timer = null; };
  const schedule = () => {
    clear();
    if (stopped || !active) return;
    const base = focus ? timing.focusedMs : timing.idleMs;
    timer = setTimeout(() => void cycle(), failures ? Math.min(base * 2 ** failures, Math.max(MAX_BACKOFF_MS, base)) : base);
  };

  async function apply(groupId: string, i: FeedItem) {
    switch (i.entityType) {
      case 'group': return sink.group(groupId, i.doc as GroupDoc);
      case 'participant': return sink.participant(groupId, i.doc as ParticipantDoc);
      case 'category': return sink.category(groupId, i.doc as CategoryDoc);
      case 'categoryOverride': return sink.categoryOverride(groupId, i.doc as CategoryOverrideDoc);
      case 'recurring': return sink.recurring?.(groupId, i.doc as RecurringDoc);
      case 'expense': return sink.expense(i.doc as ExpenseDoc);
      case 'receipt': return i.removed ? sink.receiptRemoved(groupId, i.id as string) : sink.receipt(groupId, i.doc as ReceiptDoc);
      case 'request': return sink.requestResolved?.(groupId, i.doc as RequestResolvedDoc);
      default: return undefined; // newer server entity this build doesn't know
    }
  }

  async function pollGroup(groupId: string, current: number): Promise<boolean> {
    let touched = false;
    for (;;) {
      const since = await cursors.get(groupId);
      if (!live(current)) return false;
      const feed = (await api.get(`/v1/groups/${groupId}/changes?since=${since}`)) as Feed;
      for (const i of feed.items) {
        if (!live(current)) return false;
        await apply(groupId, i);
      }
      if (!live(current)) return false;
      if (feed.items.length) touched = true;
      if (feed.nextSeq > since) await cursors.set(groupId, feed.nextSeq);
      if (!live(current)) return false;
      if (!feed.hasMore || feed.nextSeq <= since) return touched;
    }
  }

  async function once() {
    const current = generation;
    const full = !focus || Date.now() - lastFull >= timing.idleMs;
    if (full) lastFull = Date.now();
    let touched = false;
    let failed = false;
    let listingDone = false;
    let followedBeforeList: string[] = [];
    // Screens re-read SQLite on changed(). Send it before saying a feed is fresh, so "updated" never sits over
    // old numbers while later group feeds in this pass are still loading. Caller checks live(current).
    const announce = (groupId: string | null) => {
      if (!sink.feedCompleted) return;
      if (touched) { touched = false; sink.changed(); }
      sink.feedCompleted(groupId, Date.now());
    };
    try {
      // Taken before the request: a group stored on the phone by then was already committed on the server, so a
      // reply without it means the server no longer has this account in it (not a join racing this poll).
      const before = sink.goneFromServer ? await sink.activeGroupIds() : [];
      followedBeforeList = before;
      if (!live(current)) return;
      const listed = new Set<string>();
      for (const m of (await api.get('/v1/me/groups')) as MineRow[]) {
        if (!live(current)) return;
        listed.add(m.groupId);
        await sink.membership(m.groupId, m.role, m.revoked);
        if (!live(current)) return;
        if (!m.revoked && typeof m.members === 'number') await sink.members?.(m.groupId, m.members);
        const key = `${m.role}:${m.revoked}`;
        if (seen.get(m.groupId) !== key) { seen.set(m.groupId, key); touched = true; }
      }
      for (const id of before.filter((x) => !listed.has(x))) {
        if (!live(current)) return;
        await sink.goneFromServer!(id);
        if (seen.get(id) !== 'gone') { seen.set(id, 'gone'); touched = true; }
      }
      if (!live(current)) return;
      const ids = await sink.activeGroupIds();
      if (!live(current)) return;
      // Membership list has been fully read and applied, independently of individual group-feed failures.
      listingDone = true;
      announce(null);
      for (const id of full ? ids : ids.filter((x) => x === focus)) {
        if (!live(current)) return;
        try {
          if (await pollGroup(id, current)) touched = true;
          if (live(current)) announce(id);
        } catch (e) {
          if (!live(current)) return;
          sink.feedFailed?.(id);
          if (QUIET.has(codeOf(e) ?? '')) throw e;
          // A rejected group feed must back off just like a rejected group list. Otherwise a revoked
          // or misconfigured group is requested every 5s while its screen remains focused.
          failed = true;
          sink.error(`group:${id}`, e as { code?: string });
        }
      }
    } catch (e) {
      if (!live(current)) return;
      if (!listingDone) {
        sink.feedFailed?.(null);
        // A failed membership-list request prevents ALL group feeds this pass. Do not leave their last successful
        // timestamp looking current while connectivity is lost; preserve the old timestamp as visibly stale.
        for (const id of followedBeforeList) sink.feedFailed?.(id);
      }
      if (!QUIET.has(codeOf(e) ?? '')) { failed = true; sink.error('poll', e as { code?: string }); }
    }
    failures = failed ? Math.min(failures + 1, 16) : 0;
    if (touched && live(current)) sink.changed();
  }

  async function cycle() {
    clear();
    if (stopped || !active) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do { again = false; await once(); } while (again && !stopped && active);
    } finally {
      running = false;
      waiting.forEach((resolve) => resolve()); waiting.clear();
      schedule();
    }
  }

  void cycle();
  return {
    settled() { return running ? new Promise((resolve) => waiting.add(resolve)) : Promise.resolve(); },
    stop() { stopped = true; generation++; clear(); },
    refresh() { void cycle(); },
    poll() { void cycle(); },
    setActive(a) {
      if (active !== a) generation++;
      active = a;
      if (a) void cycle(); else clear();
    },
    setFocus(groupId) {
      const changed = focus !== groupId;
      focus = groupId;
      if (changed && active) void cycle();
    },
  };
}
