// A tab opened before a deploy still asks for the old build's page chunks, which no longer exist (the server answers
// with index.html, so the import fails). Reloading picks up the new build. One reload per 30 seconds, so a real
// outage shows the error screen instead of looping.
const KEY = 'monisplit.chunkReloadAt';
const GAP_MS = 30_000;

export const isChunkLoadError = (error: unknown): boolean =>
  error instanceof Error &&
  /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(error.message);

export interface ReloadDeps { now: () => number; get: () => string | null; set: (v: string) => void; reload: () => void }

const browserDeps = (): ReloadDeps => ({
  now: () => Date.now(),
  get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set: (v) => { try { sessionStorage.setItem(KEY, v); } catch { /* storage blocked: still reload once */ } },
  reload: () => location.reload(),
});

/** True when a reload was started (the caller should wait for it, not show an error). */
export function reloadForNewBuild(deps: ReloadDeps = browserDeps()): boolean {
  const last = Number(deps.get() ?? 0);
  const now = deps.now();
  if (last && now - last < GAP_MS) return false;
  deps.set(String(now));
  deps.reload();
  return true;
}

/** Wraps a lazy page import: a stale-build failure reloads the page; anything else is rethrown. */
export async function loadPage<T>(load: () => Promise<T>, reload: () => boolean = reloadForNewBuild): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (isChunkLoadError(error) && reload()) return new Promise<T>(() => {}); // the page is reloading
    throw error;
  }
}
