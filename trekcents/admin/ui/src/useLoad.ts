import { useCallback, useEffect, useState } from 'react';

/** `loadedAt` is when `data` last arrived from the server, so a page can say how fresh it is. */
export interface Loaded<T> { data: T | null; error: unknown; loading: boolean; loadedAt: number | null; reload: () => void }

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  useEffect(() => {
    let live = true;
    setLoading(true);
    run().then((d) => { if (live) { setData(d); setError(null); setLoadedAt(Date.now()); } }).catch((e) => { if (live) setError(e); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [run, tick]);
  return { data, error, loading, loadedAt, reload: () => setTick((t) => t + 1) };
}
