import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { clearStores } from '../groups/store';
import { clearLocalReceipts } from '../receipts/upload';
import { getSession, logoutRequest, setCsrf, type SessionInfo } from './api';

type State = { status: 'loading' } | { status: 'out' } | { status: 'in'; session: SessionInfo };
interface Ctx { state: State; refresh: () => Promise<void>; signOut: () => Promise<void> }
const SessionContext = createContext<Ctx | null>(null);
const CHANNEL = 'trekcents-auth';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const session = await getSession();
      setCsrf(session.csrfToken);
      setState({ status: 'in', session });
    } catch (e) {
      setCsrf(null);
      // Only a 401 means "signed out"; a network failure must not look like a logout.
      if ((e as { status?: number })?.status === 401) setState({ status: 'out' });
      else setState((s) => (s.status === 'loading' ? { status: 'out' } : s));
    }
  }, []);

  const clearLocal = useCallback(() => { setCsrf(null); clearStores(); clearLocalReceipts(); setState({ status: 'out' }); }, []);

  const signOut = useCallback(async () => {
    try { await logoutRequest(); } catch { /* the cookie is cleared server-side on success; local state is cleared either way */ }
    clearLocal();
    try { new BroadcastChannel(CHANNEL).postMessage({ type: 'logout' }); } catch { /* BroadcastChannel unavailable */ }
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
    addEventListener('pageshow', onShow);
    return () => { channel?.close(); removeEventListener('pageshow', onShow); };
  }, [refresh, clearLocal]);

  const value = useMemo(() => ({ state, refresh, signOut }), [state, refresh, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Ctx {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('SessionProvider missing');
  return ctx;
}
