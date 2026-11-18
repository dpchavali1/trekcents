import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clearPayHandles } from '../groups/localPrefs';
import { clearStores } from '../groups/store';
import { clearGroupList } from '../groups/groupListMemory';
import { clearHeldGuestLinks } from '../groups/guestLinkReuse';
import { clearLocalReceipts, restoreLocalReceipts } from '../receipts/upload';
import { clearAllItems } from '../routes/itemStore';
import { getSession, logoutRequest, setAccount, setCsrf, type SessionInfo } from './api';

type State = { status: 'loading' } | { status: 'out' } | { status: 'unavailable' } | { status: 'in'; session: SessionInfo };
interface Ctx { state: State; refresh: () => Promise<void>; signOut: () => Promise<void>; forget: () => void }
const SessionContext = createContext<Ctx | null>(null);
const CHANNEL = 'trekcents-auth';
// "This browser was signed in last time": no account id, only read by public/prerender-gate.js so a signed-in visitor
// never sees the pre-rendered signed-out Home flash before the app starts. Removed with the rest on sign-out.
export const SIGNED_IN_KEY = 'monisplit.signedIn';
const markSignedIn = (on: boolean) => {
  try { if (on) localStorage.setItem(SIGNED_IN_KEY, '1'); else localStorage.removeItem(SIGNED_IN_KEY); } catch { /* storage unavailable */ }
};

/** Build-time pre-rendering only: the signed-out state, with no session request. */
export function SignedOutSession({ children }: { children: ReactNode }) {
  const value = useMemo<Ctx>(() => ({ state: { status: 'out' }, refresh: async () => {}, signOut: async () => {}, forget: () => {} }), []);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const generation = useRef(0);
  const uid = useRef<string | null>(null);

  // `expired`: the server dropped the session, the user didn't sign out, so unsent receipt photos stay on the device
  // for when they sign back in (review finding 8).
  const clearLocal = useCallback((expired = false) => {
    generation.current++;
    uid.current = null;
    setCsrf(null); setAccount(null); clearStores(); clearGroupList(); clearHeldGuestLinks(); clearLocalReceipts({ keepVault: expired }); clearAllItems(); markSignedIn(false); setState({ status: 'out' });
  }, []);

  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const session = await getSession();
      if (current !== generation.current) return;
      if (uid.current && uid.current !== session.uid) { clearStores(); clearGroupList(); clearHeldGuestLinks(); clearLocalReceipts(); clearAllItems(); }
      uid.current = session.uid;
      setAccount(session.uid);
      void restoreLocalReceipts(session.uid);
      setCsrf(session.csrfToken);
      markSignedIn(true);
      setState({ status: 'in', session });
    } catch (e) {
      if (current !== generation.current) return;
      // Only a 401 means "signed out"; a network failure must not look like a logout.
      if ((e as { status?: number })?.status === 401) clearLocal(true);
      else setState((s) => (s.status === 'loading' || s.status === 'unavailable' ? { status: 'unavailable' } : s));
    }
  }, [clearLocal]);

  /** The account no longer exists server-side: drop everything local without calling logout. */
  const forget = useCallback(() => {
    if (uid.current) clearPayHandles(uid.current);
    clearLocal();
    try { const channel = new BroadcastChannel(CHANNEL); channel.postMessage({ type: 'logout' }); channel.close(); } catch { /* BroadcastChannel unavailable */ }
  }, [clearLocal]);

  const signOut = useCallback(async () => {
    // Keep the signed-in state if the request failed: the server may still accept the cookie.
    const signedOut = uid.current;
    await logoutRequest();
    // Payment destinations are per account already; an explicit sign-out also removes them so a shared browser keeps none.
    if (signedOut) clearPayHandles(signedOut);
    clearLocal();
    try { const channel = new BroadcastChannel(CHANNEL); channel.postMessage({ type: 'logout' }); channel.close(); } catch { /* BroadcastChannel unavailable */ }
  }, [clearLocal]);

  useEffect(() => {
    void refresh();
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = (e) => { if (e.data?.type === 'logout') clearLocal(); };
    } catch { /* BroadcastChannel unavailable */ }
    // Back/forward cache can show a signed-in page after logout; re-check before trusting it.
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) void refresh(); };
    const onExpired = () => clearLocal(true);
    // The cookie now belongs to another account (signed in from another tab): show whichever account it really is.
    const onAccountChanged = () => void refresh();
    addEventListener('pageshow', onShow);
    addEventListener('trekcents:session-expired', onExpired);
    addEventListener('trekcents:account-changed', onAccountChanged);
    return () => {
      generation.current++; channel?.close(); removeEventListener('pageshow', onShow);
      removeEventListener('trekcents:session-expired', onExpired); removeEventListener('trekcents:account-changed', onAccountChanged);
    };
  }, [refresh, clearLocal]);

  const value = useMemo(() => ({ state, refresh, signOut, forget }), [state, refresh, signOut, forget]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Ctx {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('SessionProvider missing');
  return ctx;
}
