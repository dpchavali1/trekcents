// iOS: mirrors the minimal writable-group list into the App Group whenever memberships change, when
// the account changes, and as the app goes to the background (spec 16). It renders nothing. The
// snapshot is picker convenience only; the main app re-checks membership on import.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { getShareBridge } from '../../data/shareBridge';
import { syncSnapshot } from '../../data/shareInbox';
import { useAppData } from '../app/AppData';

export function ShareSnapshotSync() {
  const app = useAppData();
  const last = useRef<{ key: string; at: number } | null>(null);
  const lastUid = useRef<string | null>(null);

  useEffect(() => {
    const bridge = getShareBridge();
    if (!bridge) return;
    let live = true;
    const publish = async (force: boolean) => {
      const a = app;
      // A different account (or sign-out) must not leave the previous account's groups visible.
      if (lastUid.current !== a.uid) {
        last.current = null;
        if (lastUid.current !== null) await bridge.clearSnapshot().catch(() => undefined);
        lastUid.current = a.uid;
      }
      const groups = a.uid ? await a.groups.shareGroups(a.uid) : [];
      if (!live) return;
      last.current = await syncSnapshot(bridge, { uid: a.uid, groups, now: a.deps.now(), last: force && last.current ? { ...last.current, at: 0 } : last.current }).catch(() => last.current);
    };
    void publish(false);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'background') void publish(true); });
    return () => {
      live = false;
      sub.remove();
    };
    // `app` changes with every version; the effect is keyed on what actually matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.uid, app.version]);

  return null;
}
