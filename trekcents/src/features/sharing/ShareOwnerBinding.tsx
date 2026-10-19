// iOS: keeps the Share Extension's owner binding (hash of the signed-in account + a timestamp) fresh. Written on
// sign-in, on every return to the foreground and when the data changes (throttled); deleted on sign-out so the
// extension stops staging immediately. Renders nothing. Does nothing off iOS.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { getShareBridge } from '../../data/shareBridge';
import { syncOwnerBinding } from '../../share/ownerBinding';
import { useAppData } from '../app/AppData';
import { useOwnerHash } from './useOwnerHash';

const RESYNC_MS = 60_000;

export function ShareOwnerBinding() {
  const app = useAppData();
  const hash = useOwnerHash();
  const lastAt = useRef(0);
  const now = app.deps.now;

  useEffect(() => {
    const bridge = getShareBridge();
    if (!bridge || hash === undefined) return;
    const write = () => {
      lastAt.current = now();
      void syncOwnerBinding(bridge, hash);
    };
    // Data changes (for example a local wipe that cleared the App Group) re-bind, at most once a minute.
    if (hash === null || now() - lastAt.current >= RESYNC_MS) write();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') write(); });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash, app.version]);

  return null;
}
