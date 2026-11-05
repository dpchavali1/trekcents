// Loads the remote kill list into the feature flags (see setRemoteOff in ./features). Phone and web share this;
// each passes its own storage and fetch. The last value received is kept, so a feature switched off stays off
// offline and at the next start, until the server list no longer names it.
import { parseKillList, setRemoteOff } from './features';

export interface KillSwitchDeps {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  // Resolves to the `data` of GET /v1/config.
  fetchConfig(): Promise<unknown>;
}

// Applies the cached list. Never throws: a broken cache means nothing switched off.
export async function applyCachedKillList(deps: Pick<KillSwitchDeps, 'read'>): Promise<void> {
  try {
    const raw = await deps.read();
    if (raw) setRemoteOff(parseKillList(JSON.parse(raw)));
  } catch {
    // keep the flags as they are
  }
}

// Fetches and applies the server list. Offline or a bad reply keeps the last applied list.
// `onConfig` sees the raw reply first (the phone reads minAppVersion from it); it never blocks the list.
export async function refreshKillList(deps: Pick<KillSwitchDeps, 'write' | 'fetchConfig'> & { onConfig?: (data: unknown) => void }): Promise<void> {
  let data: unknown;
  try {
    data = await deps.fetchConfig();
  } catch {
    return;
  }
  try {
    deps.onConfig?.(data);
  } catch {
    // a failing observer must not keep the kill list from applying
  }
  const list = (data as { featuresOff?: unknown } | null)?.featuresOff;
  if (!Array.isArray(list)) return;
  const off = parseKillList(list);
  setRemoteOff(off);
  try {
    await deps.write(JSON.stringify(off));
  } catch {
    // applied for this run; the next start fetches again
  }
}

// A long-running app process or browser tab must notice an operator turning a feature off (and the phone a raised
// minimum version) without a restart: refresh now, every `intervalMs`, and on each wake (foreground, back online).
// Wakes closer than `minGapMs` to the last fetch are skipped so quick app switches don't hammer /v1/config, and only
// one fetch runs at a time. Each fetch goes through refreshKillList, so an outage keeps the last list applied.
export function keepKillListFresh(
  deps: Parameters<typeof refreshKillList>[0],
  opts: { intervalMs: number; minGapMs: number; onWake(wake: () => void): () => void; now?: () => number },
): () => void {
  const now = opts.now ?? Date.now;
  let last = -Infinity;
  let busy = false;
  const run = (force: boolean) => {
    if (busy || (!force && now() - last < opts.minGapMs)) return;
    busy = true;
    last = now();
    void refreshKillList(deps).finally(() => { busy = false; });
  };
  run(true);
  const timer = setInterval(() => run(true), opts.intervalMs);
  const unsubscribe = opts.onWake(() => run(false));
  return () => { clearInterval(timer); unsubscribe(); };
}
