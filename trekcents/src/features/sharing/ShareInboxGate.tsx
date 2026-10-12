// iOS: on start and on returning to the foreground, look for items the Share Extension staged
// (spec 15 "Main app import"). One item opens the normal Share Review; several show a banner and
// are never added silently. Scanning only validates and purges; the item is claimed and shown by
// the /share screen, and only an explicit Add there saves anything. Does nothing off iOS.
import { router, usePathname } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getShareBridge } from '../../data/shareBridge';
import { scanInbox } from '../../data/shareInbox';
import { tr } from '../../i18n';
import { useAppLock } from '../../security/AppLockGate';
import { importLedger } from '../../share/state';
import { GUTTER, type as fontSize, useTheme } from '../../theme';
import { useAppData } from '../app/AppData';

export function ShareInboxGate() {
  const app = useAppData();
  const lock = useAppLock();
  const pathname = usePathname();
  const t = useTheme();
  const top = useSafeAreaInsets().top;
  const bridge = getShareBridge();
  const [waiting, setWaiting] = useState(0);
  const [foreground, setForeground] = useState(0);
  const uid = app.uid;
  const locked = lock.locked;
  const now = app.deps.now;
  // Nothing is scanned or shown while locked, signed out, off iOS, or already on the review screen.
  const active = !!bridge && !!uid && !locked && pathname !== '/share';

  useEffect(() => {
    if (!bridge) return;
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setForeground((n) => n + 1); });
    return () => sub.remove();
  }, [bridge]);

  useEffect(() => {
    if (!active) return;
    let live = true;
    void scanInbox(bridge!, { uid: uid!, now: now(), ledger: importLedger }).then(({ envelopes }) => {
      if (!live) return;
      if (envelopes.length === 1) router.push('/share');
      setWaiting(envelopes.length > 1 ? envelopes.length : 0);
    });
    return () => {
      live = false;
    };
  }, [active, bridge, uid, foreground, now]);

  if (!active || !waiting) return null;
  return (
    <View accessibilityLiveRegion="polite" testID="share-inbox-banner"
      style={{ position: 'absolute', top: top + 8, left: GUTTER, right: GUTTER, backgroundColor: t.goodBg, borderRadius: 12, padding: 12 }}>
      <Pressable accessibilityRole="button" onPress={() => router.push('/share')} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: t.good, fontSize: fontSize.body, fontWeight: '700' }}>{tr('{0} shared items waiting', [waiting])}</Text>
        <Text style={{ color: t.good, fontSize: fontSize.body }}>{tr('Tap to review them one at a time.')}</Text>
      </Pressable>
    </View>
  );
}
