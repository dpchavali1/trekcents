import { REQUEST_EXPIRY_MS } from '../../../src/domain/membershipCommands';
import type { Processed } from './process';

/**
 * The on-device copy of receipt bytes the server does not have yet (review finding 8): a reload, a closed tab or an
 * eviction of the page must not lose the only copy while an expense or a days-long approval request names the photo.
 * Records are scoped to the signed-in uid, dropped on sign-out, and expire once no approval could still be pending.
 */
export interface VaultRecord {
  uid: string; kind: 'pending' | 'held'; savedAt: number;
  groupId: string; expenseId: string; receiptId: string; requestId?: string; processed: Processed;
}
export interface ReceiptVault {
  put(r: VaultRecord): Promise<void>;
  remove(receiptId: string): Promise<void>;
  /** This uid's records still inside retention; expired ones and other accounts' leftovers are deleted. */
  load(uid: string, now: number): Promise<VaultRecord[]>;
  clear(): Promise<void>;
}

/** An approval request expires after REQUEST_EXPIRY_MS; a day of slack covers clock skew and the final poll. */
export const RETENTION_MS = REQUEST_EXPIRY_MS + 24 * 3600_000;

const DB = 'trekcents-receipts', STORE = 'pending';
const done = (t: IDBTransaction) => new Promise<void>((ok, fail) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => fail(t.error); });

function idbVault(factory: IDBFactory): ReceiptVault {
  let db: Promise<IDBDatabase> | null = null;
  const open = () => (db ??= new Promise<IDBDatabase>((ok, fail) => {
    const req = factory.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: 'receiptId' }); };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => { db = null; fail(req.error); };
  }));
  const tx = async (mode: IDBTransactionMode, fn: (s: IDBObjectStore) => void) => {
    const t = (await open()).transaction(STORE, mode); fn(t.objectStore(STORE)); await done(t);
  };
  return {
    put: (r) => tx('readwrite', (s) => s.put(r)),
    remove: (id) => tx('readwrite', (s) => s.delete(id)),
    clear: () => tx('readwrite', (s) => s.clear()),
    async load(uid, now) {
      let all: VaultRecord[] = [];
      await tx('readwrite', (s) => {
        const req = s.getAll();
        req.onsuccess = () => {
          all = req.result as VaultRecord[];
          for (const r of all) if (r.uid !== uid || now - r.savedAt > RETENTION_MS) s.delete(r.receiptId);
        };
      });
      return all.filter((r) => r.uid === uid && now - r.savedAt <= RETENTION_MS);
    },
  };
}

/** Private mode or a browser without IndexedDB falls back to memory-only behaviour rather than failing the photo. */
const none: ReceiptVault = { put: async () => {}, remove: async () => {}, load: async () => [], clear: async () => {} };
export const defaultVault = (): ReceiptVault => (typeof indexedDB === 'undefined' ? none : idbVault(indexedDB));
