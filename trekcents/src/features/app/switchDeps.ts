import { cloudCredentials } from '../../data/cloud';
import { dismissNotifications } from '../../data/pushNative';
import { createCaptureRepo } from '../../data/captureDrafts';
import { nativeCaptureFiles } from '../../data/captureFiles';
import { nativeReceiptFiles } from '../../data/receiptFiles';
import { sweepReceiptFiles } from '../../data/receipts';
import type { SqlDb } from '../../data/sql';
import { beginSwitch, finishSwitch, SwitchCleanupError, type SwitchDeps } from '../../data/wipe';
import { clearAllItems } from '../expenses/itemStore';
import { clearAllDrafts } from '../expenses/entryDraft';
import { clearPayHandles } from '../settings/payHandles';
import { clearShareState } from '../../share/state';
import { clearGuestLinks } from '../../data/guestLinkStore';
import { sweepOcrTemps } from '../../data/ocrImage';
import { sweepShareCaches } from '../sharing/shareCache';
import { clearCsvExports } from '../sharing/shareFile';
import { clearTripPdfs } from '../dashboard/tripPdf';
import { takeFault } from '../../data/faultSwitch';

// The phone's side of an identity switch (../../data/wipe): its credentials, plus what lives outside SQLite.
export const nativeSwitchDeps = (db: SqlDb, now: () => number): SwitchDeps => ({
  db,
  credentials: cloudCredentials(),
  async cleanup() {
    // Debug builds only: fails before anything outside SQLite is erased, like a storage error would leave it.
    if (takeFault('erase')) throw new SwitchCleanupError(new Error('Forced by the dev fault switch'));
    await sweepReceiptFiles(db, nativeReceiptFiles, now(), 0); // the rows are gone, so no photo is still being added
    // Saved-for-later captures belong to the account that saved them: their rows went with the wipe, so every image is an orphan now.
    await createCaptureRepo(db, nativeCaptureFiles, { now, uuid: () => '' }).purgeOrphans(0).catch(() => undefined);
    // Item memory, expense drafts and the person's own payment handles are keyed without an account, so the next account
    // would read them; view-only link URLs this phone made could be re-shared. All are tried, and any failure fails the
    // switch closed (it stays journaled and is retried).
    // A pending shared item (iOS App Group envelope, snapshot, owner binding) must not outlive the data it was meant for.
    const erased = await Promise.allSettled([clearAllItems(), clearAllDrafts(), clearPayHandles(), clearGuestLinks(), clearShareState()]);
    // Cache copies (OCR scans, shared screenshots, exported group reports: CSV and PDF): best effort, the OS may purge them anyway.
    sweepOcrTemps();
    sweepShareCaches();
    clearCsvExports();
    clearTripPdfs();
    await dismissNotifications().catch(() => undefined); // best effort: tray entries hold no data, only a stale ref
    const failed = erased.find((r) => r.status === 'rejected');
    if (failed) throw new SwitchCleanupError(failed.reason);
  },
});

// Data, credential and owner record go together: journaled first, so a crash part-way is finished on the next launch.
// Throws (SwitchCleanupError or a storage error) with the journal still in place; calling it again retries.
export async function resetPhoneIdentity(db: SqlDb, now: () => number, from: string | null): Promise<void> {
  await beginSwitch(db, 'reset', from);
  await finishSwitch(nativeSwitchDeps(db, now));
}
