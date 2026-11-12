// iOS: on start and on returning to the foreground, look for items the Share Extension staged.
//  - v2 envelopes ("Save to MoniSplit") are imported into the Capture Inbox through the durable handoff
//    (importEnvelopeToInbox). Nothing navigates: a small banner says what happened and links to the Inbox, and Home
//    shows the Inbox count. Nothing becomes an expense until the person reviews and adds it.
//  - v1 envelopes already pending from before the Inbox existed stay readable: a banner offers the old one-at-a-time
//    review at /share. They are not imported, not deleted, and expire on their own 24h TTL.
// Nothing is scanned or shown while locked, signed out, or off iOS. Does nothing off iOS.
import { router, usePathname } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getShareBridge } from '../../data/shareBridge';
import { importEnvelopeToInbox, scanInbox, type ImportOutcome } from '../../data/shareInbox';
import { tr } from '../../i18n';
import { useAppLock } from '../../security/AppLockGate';
import { ENVELOPE_SCHEMA_V1 } from '../../share/envelope';
import { importLedger } from '../../share/state';
import { GUTTER, type as fontSize, useTheme, space, radius, TOUCH } from '../../theme';
import { useAppData } from '../app/AppData';
import { candidateFromEnvelope, extraCandidatesFromEnvelope } from '../inbox/draftCandidate';
import { importCacheFileUri, removeCacheFile, sweepImportDir, verifyAttachment } from './shareCache';
import { useOwnerHash } from './useOwnerHash';

type Banner = { kind: 'legacy'; n: number } | { kind: 'saved'; n: number } | { kind: 'full' } | { kind: 'retry' };

export function ShareInboxGate() {
  const app = useAppData();
  const lock = useAppLock();
  const t = useTheme();
  const top = useSafeAreaInsets().top;
  const bridge = getShareBridge();
  const hash = useOwnerHash();
  const [banner, setBanner] = useState<Banner | null>(null);
  const [foreground, setForeground] = useState(0);
  const running = useRef(false);
  const skipped = useRef(false); // a trigger arrived while a scan was running
  const uid = app.uid;
  const uidNow = useRef(uid); // latest account, readable from the running scan
  useEffect(() => {
    uidNow.current = uid;
  }, [uid]);
  const now = app.deps.now;
  // Not while /share is reviewing: its claimed envelope is still on disk and would be counted as waiting again.
  const onShare = usePathname() === '/share';
  const active = !!bridge && !!uid && !!hash && !lock.locked && !onShare;

  useEffect(() => {
    if (!bridge) return;
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setForeground((n) => n + 1); });
    return () => sub.remove();
  }, [bridge]);

  useEffect(() => {
    if (!active) return;
    if (running.current) {
      skipped.current = true;
      return;
    }
    running.current = true;
    skipped.current = false;
    let live = true;
    void (async () => {
      sweepImportDir();
      const { envelopes } = await scanInbox(bridge!, { uid: uid!, uidHash: hash, now: now(), ledger: importLedger });
      const fresh = envelopes.filter((e) => e.schemaVersion !== ENVELOPE_SCHEMA_V1);
      const legacy = envelopes.length - fresh.length;
      let saved = 0;
      let problem: 'full' | 'retry' | null = null;
      if (fresh.length) {
        const cards = await app.groups.homeCards(uid!);
        const writableGroupIds = cards.filter((c) => !c.revoked && c.role !== 'viewer').map((c) => c.groupId);
        for (const env of fresh) {
          if (uidNow.current !== uid) break; // account switched mid-scan: never write the old account's row or file
          const r: ImportOutcome = await importEnvelopeToInbox(bridge!, env, {
            ownerUid: uid!, ledger: importLedger, captures: app.captures, writableGroupIds,
            cacheFileUri: importCacheFileUri, verifyAttachment, removeCache: removeCacheFile,
            candidateFor: (e) => candidateFromEnvelope(e, now()),
            extraCandidatesFor: (e) => extraCandidatesFromEnvelope(e, now()),
          }).catch((): ImportOutcome => ({ status: 'RETRY', reason: 'ERROR' }));
          if (r.status === 'IMPORTED' && !r.duplicate) saved += 1;
          if (r.status === 'RETRY') {
            problem = r.reason === 'CAP_COUNT' || r.reason === 'CAP_BYTES' ? 'full' : 'retry';
            if (problem === 'full') break; // every later one would hit the same cap
          }
        }
        if (saved > 0) app.changed();
      }
      if (!live) return;
      setBanner(legacy > 0 ? { kind: 'legacy', n: legacy } : problem ? { kind: problem } : saved > 0 ? { kind: 'saved', n: saved } : null);
    })()
      .catch(() => undefined)
      .finally(() => {
        running.current = false;
        if (skipped.current) setForeground((n) => n + 1); // run the scan that was skipped
      });
    return () => {
      live = false;
    };
    // `app` changes with every version; the scan is keyed on what matters (account, lock, foreground).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bridge, uid, hash, foreground]);

  if (!active || !banner) return null;
  const go = () => {
    const to = banner.kind === 'legacy' ? '/share' : '/inbox';
    if (banner.kind === 'saved') setBanner(null);
    router.push(to);
  };
  const [title, hint] =
    banner.kind === 'legacy' ? [tr('{0} shared items waiting', [banner.n]), tr('Tap to review them one at a time.')]
    : banner.kind === 'saved' ? [tr('{0} shared items saved to your Inbox', [banner.n]), tr('Tap to open your Inbox.')]
    : banner.kind === 'full' ? [tr('Your Inbox is full'), tr('Review or discard some items so shared ones can be saved. Unsaved shares are removed after 24 hours.')]
    : [tr("A shared item couldn't be saved yet"), tr('MoniSplit will try again next time you open it.')];
  return (
    <View accessibilityLiveRegion="polite" testID="share-inbox-banner"
      style={{ position: 'absolute', top: top + space.sm, left: GUTTER, right: GUTTER, backgroundColor: t.goodBg, borderRadius: radius.md, padding: space.md }}>
      <Pressable accessibilityRole="button" onPress={go} style={{ minHeight: TOUCH, justifyContent: 'center' }}>
        <Text style={{ color: t.good, fontSize: fontSize.body, fontWeight: '700' }}>{title}</Text>
        <Text style={{ color: t.good, fontSize: fontSize.body }}>{hint}</Text>
      </Pressable>
    </View>
  );
}
