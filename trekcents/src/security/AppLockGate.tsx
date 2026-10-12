import { tr } from '../i18n';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { Body, Button, Heading } from '../components/ui';
import { GUTTER, useTheme } from '../theme';
import { authenticate, lockAvailable, readLockEnabled, shouldRelock, writeLockEnabled } from './appLock';

export type LockChange = 'ok' | 'unavailable' | 'failed';
// `locked` is true while the cover is up; screens holding private input (a shared payload) wait for it to clear.
interface Lock { enabled: boolean; locked: boolean; setEnabled: (on: boolean) => Promise<LockChange> }
const Ctx = createContext<Lock>({ enabled: false, locked: false, setEnabled: async () => 'unavailable' });
export const useAppLock = () => useContext(Ctx);

export function AppLockGate({ children, now = Date.now }: { children: ReactNode; now?: () => number }) {
  const t = useTheme();
  const [enabled, setEnabledState] = useState<boolean | null>(null);
  const [locked, setLocked] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const leftAt = useRef<number | null>(null);
  // The system prompt itself backgrounds the app; that must not re-lock it.
  const prompting = useRef(false);
  const enabledRef = useRef(false);

  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (await authenticate(tr("Unlock MoniSplit"))) setLocked(false);
    } finally {
      prompting.current = false;
    }
  }, []);

  useEffect(() => {
    let live = true;
    readLockEnabled().then((on) => {
      if (!live) return;
      enabledRef.current = on;
      setEnabledState(on);
      if (on) void unlock(); else setLocked(false);
    }).catch(() => { if (live) setReadFailed(true); });
    return () => { live = false; };
  }, [unlock, readAttempt]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (prompting.current) return;
      if (s !== 'active') { leftAt.current ??= now(); return; }
      if (shouldRelock(enabledRef.current, leftAt.current, now())) { setLocked(true); void unlock(); }
      leftAt.current = null;
    });
    return () => sub.remove();
  }, [now, unlock]);

  const setEnabled = useCallback(async (on: boolean): Promise<LockChange> => {
    if (on && !(await lockAvailable())) return 'unavailable';
    // Turning it on or off needs the owner of the phone to prove it.
    prompting.current = true;
    let ok = false;
    try { ok = await authenticate(on ? tr("Turn on app lock") : tr("Turn off app lock")); } finally { prompting.current = false; }
    if (!ok) return 'failed';
    await writeLockEnabled(on);
    enabledRef.current = on;
    setEnabledState(on);
    return 'ok';
  }, []);

  const covered = enabled === null || locked;
  const value = useMemo(() => ({ enabled: !!enabled, locked: covered, setEnabled }), [enabled, covered, setEnabled]);
  return (
    <Ctx.Provider value={value}>
      <View style={{ flex: 1 }} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={covered}>
        {children}
      </View>
      {covered ? (
        <View
          testID="lock-screen"
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.bg, justifyContent: 'center', padding: GUTTER, gap: 12 }}
        >
          {readFailed ? (
            <>
              <Body>{tr("Something went wrong. Please try again.")}</Body>
              <Button title={tr("Try again")} onPress={() => { setReadFailed(false); setReadAttempt((n) => n + 1); }} testID="retry-lock" />
            </>
          ) : enabled ? (
            <>
              <Heading level={2}>{tr("MoniSplit is locked")}</Heading>
              <Body muted>{tr("Unlock with your fingerprint, face or phone screen lock.")}</Body>
              <Button title={tr("Unlock")} onPress={() => void unlock()} testID="unlock" />
            </>
          ) : null}
        </View>
      ) : null}
    </Ctx.Provider>
  );
}
