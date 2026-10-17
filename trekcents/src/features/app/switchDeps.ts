import { cloudCredentials } from '../../data/cloud';
import { dismissNotifications } from '../../data/pushNative';
import { nativeReceiptFiles } from '../../data/receiptFiles';
import { sweepReceiptFiles } from '../../data/receipts';
import type { SqlDb } from '../../data/sql';
import type { SwitchDeps } from '../../data/wipe';
import { clearAllItems } from '../expenses/itemStore';
import { clearShareState } from '../../share/state';

// The phone's side of an identity switch (../../data/wipe): its credentials, plus what lives outside SQLite.
export const nativeSwitchDeps = (db: SqlDb, now: () => number): SwitchDeps => ({
  db,
  credentials: cloudCredentials(),
  async cleanup() {
    await sweepReceiptFiles(db, nativeReceiptFiles, now(), 0); // the rows are gone, so no photo is still being added
    await clearAllItems().catch(() => undefined);
    await clearShareState(); // a pending shared item must not outlive the data it was meant for
    await dismissNotifications().catch(() => undefined); // best effort: tray entries hold no data, only a stale ref
  },
});
