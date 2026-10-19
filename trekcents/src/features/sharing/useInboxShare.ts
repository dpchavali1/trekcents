// iOS: turns the oldest valid pending Share Extension envelope into the same payload shape the
// Android receiver supplies, so ShareImportScreen validates, parses, reviews and saves it through
// one path. Android and web never reach the bridge (it is null there).
import { useEffect, useRef, useState } from 'react';
import { getShareBridge } from '../../data/shareBridge';
import { claimEnvelope, scanInbox, type ClaimedShare } from '../../data/shareInbox';
import { importLedger } from '../../share/state';
import { useAppData } from '../app/AppData';
import { removeCacheFile, reviewCacheFileUri as cacheFileUri, reviewDir, sweepDir, verifyAttachment } from './shareCache';
import { ENVELOPE_SCHEMA_V1 } from '../../share/envelope';

export type InboxShare =
  | { status: 'off' | 'loading' | 'empty' }
  | { status: 'ready'; claimed: ClaimedShare; remaining: number };

// `enabled` is false while the app lock is up: nothing is claimed or shown until it is unlocked.
export function useInboxShare(enabled: boolean): InboxShare {
  const app = useAppData();
  const bridge = getShareBridge();
  const [state, setState] = useState<InboxShare>({ status: bridge ? 'loading' : 'off' });
  const started = useRef(false);
  const claimedUri = useRef<string | null>(null);
  const claimedComplete = useRef<(() => Promise<void>) | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!bridge || !enabled || !app.uid || started.current) return;
    started.current = true;
    const uid = app.uid;
    void (async () => {
      sweepDir(reviewDir()); // anything left from a session that was killed mid-review (the claimed envelope was already deleted)
      const scanned = await scanInbox(bridge, { uid, now: app.deps.now(), ledger: importLedger });
      // v2 envelopes go to the Inbox (ShareInboxGate); this screen is the direct review of envelopes staged before PR 02b.
      const envelopes = scanned.envelopes.filter((e) => e.schemaVersion === ENVELOPE_SCHEMA_V1);
      if (!envelopes.length) {
        if (mounted.current) setState({ status: 'empty' });
        return;
      }
      const cards = await app.groups.homeCards(uid);
      const writableGroupIds = cards.filter((c) => !c.revoked && c.role !== 'viewer').map((c) => c.groupId);
      // A share whose attachment can't be copied stays pending (retried next time); it must not hide the
      // ones behind it, so try each in order until one claims.
      let claimed: ClaimedShare | null = null;
      let tried = 0;
      while (!claimed && tried < envelopes.length) {
        claimed = await claimEnvelope(bridge, envelopes[tried], { ledger: importLedger, cacheFileUri, writableGroupIds, verifyAttachment });
        tried += 1;
      }
      if (claimed?.attachmentUri) claimedUri.current = claimed.attachmentUri;
      if (claimed) claimedComplete.current = claimed.complete;
      if (mounted.current) setState(claimed ? { status: 'ready', claimed, remaining: envelopes.length - tried } : { status: 'empty' });
    })().catch(() => mounted.current && setState({ status: 'empty' }));
  }, [bridge, enabled, app]);

  // Add, Cancel or leaving the screen: the app-cache copy of a shared image goes with it.
  useEffect(
    () => () => {
      // Leaving the screen by any route ends the review: record the import and drop the envelope.
      void claimedComplete.current?.();
      if (claimedUri.current) removeCacheFile(claimedUri.current);
    },
    [],
  );

  return bridge && !app.uid ? { status: 'empty' } : state;
}
