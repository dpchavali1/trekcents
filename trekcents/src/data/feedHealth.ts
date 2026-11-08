// Incoming feed freshness, separate from outgoing outbox/receipt state.
// One instance per signed-in account (owned by AppDataProvider); never persist across an account switch.
// A timestamp means the Worker feed finished applying to SQLite, NOT merely that a request started.
export interface FeedStatus { at: number | null; failed: boolean }
const UNKNOWN: FeedStatus = Object.freeze({ at: null, failed: false });

export class FeedHealth {
  private listing: FeedStatus = UNKNOWN;
  private groups = new Map<string, FeedStatus>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getListing = (): FeedStatus => this.listing;
  getGroup = (groupId: string): FeedStatus => this.groups.get(groupId) ?? UNKNOWN;

  succeeded(groupId: string | null, at: number): void {
    if (!Number.isFinite(at)) return;
    const next: FeedStatus = { at, failed: false };
    if (groupId === null) this.listing = next;
    else this.groups.set(groupId, next);
    this.notify();
  }
  failed(groupId: string | null): void {
    const previous = groupId === null ? this.listing : this.getGroup(groupId);
    if (previous.failed) return;
    const next: FeedStatus = { at: previous.at, failed: true };
    if (groupId === null) this.listing = next;
    else this.groups.set(groupId, next);
    this.notify();
  }
  private notify(): void { this.listeners.forEach((listener) => listener()); }
}
