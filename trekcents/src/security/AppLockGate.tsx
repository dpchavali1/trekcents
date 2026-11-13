import { tr } from '../i18n';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { Body, Button, Heading } from '../components/ui';
import { GUTTER, useTheme, space } from '../theme';
import { authenticate, lockAvailable, readLockEnabled, readRelockAfter, RELOCK_AFTER_MS, shouldRelock, writeLockEnabled, writeRelockAfter } from './appLock';

export type LockChange = 'ok' | 'unavailable' | 'failed';
// `locked` is true while the cover is up; screens holding private input (a shared payload) wait for it to clear.
// `concealed` is `locked` plus the background privacy shield (app not active while lock is on); native
// surfaces such as Modal float above the cover view, so they must unmount while it is true.
// `relockAfter` is how long the app may stay in the background before it locks again (ms; 0 = straight away).
interface Lock { enabled: boolean; locked: boolean; concealed: boolean; relockAfter: number; setEnabled: (on: boolean) => Promise<LockChange>; setRelockAfter: (ms: number) => Promise<LockChange>; clear: () => Promise<void> }
const Ctx = createContext<Lock>({ enabled: false, locked: false, concealed: false, relockAfter: RELOCK_AFTER_MS, setEnabled: async () => 'unavailable', setRelockAfter: async () => 'unavailable', clear: async () => undefined });
export const useAppLock = () => useContext(Ctx);

export function AppLockGate({ children, now = Date.now }: { children: ReactNode; now?: () => number }) {
  const t = useTheme();
  const [enabled, setEnabledState] = useState<boolean | null>(null);
  const [locked, setLocked] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [shielded, setShielded] = useState(false);
  const leftAt = useRef<number | null>(null);
  // The system prompt itself backgrounds the app; that must not re-lock it.
  const prompting = useRef(false);
  const enabledRef = useRef(false);
  const [relockAfter, setRelockAfterState] = useState(RELOCK_AFTER_MS);
  const relockRef = useRef(RELOCK_AFTER_MS);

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
      // After the lock flag, so a failed flag read is never masked; readRelockAfter itself never throws.
      void readRelockAfter().then((ms) => { if (live) { relockRef.current = ms; setRelockAfterState(ms); } });
      enabledRef.current = on;
      setEnabledState(on);
      if (on) void unlock(); else setLocked(false);
    }).catch(() => { if (live) setReadFailed(true); });
    return () => { live = false; };
  }, [unlock, readAttempt]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (prompting.current) return;
      // Privacy shield: cover the UI before the app-switcher snapshot is taken, then lift it on return.
      setShielded(s !== 'active' && enabledRef.current);
      if (s !== 'active') { leftAt.current ??= now(); return; }
      if (shouldRelock(enabledRef.current, leftAt.current, now(), relockRef.current)) { setLocked(true); void unlock(); }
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

  // A longer delay weakens the lock, so it needs the phone to confirm it is you; a shorter one doesn't.
  const setRelockAfter = useCallback(async (ms: number): Promise<LockChange> => {
    if (ms > relockRef.current) {
      prompting.current = true;
      let ok = false;
      try { ok = await authenticate(tr("Change app lock delay")); } finally { prompting.current = false; }
      if (!ok) return 'failed';
    }
    await writeRelockAfter(ms);
    relockRef.current = ms;
    setRelockAfterState(ms);
    return 'ok';
  }, []);

  // Signing out removes every trip, so the lock has nothing left to protect: switch it off without a prompt.
  const clear = useCallback(async () => {
    await writeLockEnabled(false);
    await writeRelockAfter(RELOCK_AFTER_MS);
    enabledRef.current = false;
    setEnabledState(false);
    relockRef.current = RELOCK_AFTER_MS;
    setRelockAfterState(RELOCK_AFTER_MS);
  }, []);

  const covered = enabled === null || locked;
  const concealed = covered || shielded;
  const value = useMemo(() => ({ enabled: !!enabled, locked: covered, concealed, relockAfter, setEnabled, setRelockAfter, clear }), [enabled, covered, concealed, relockAfter, setEnabled, setRelockAfter, clear]);
  return (
    <Ctx.Provider value={value}>
      <View style={{ flex: 1 }} importantForAccessibility={concealed ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={concealed}>
        {children}
      </View>
      {concealed ? (
        <View
          testID="lock-screen"
          style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.bg, justifyContent: 'center', padding: GUTTER, gap: space.md }}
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
