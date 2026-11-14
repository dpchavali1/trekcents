import { describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, loadPage, reloadForNewBuild, type ReloadDeps } from '../src/routes/chunkReload';

const stale = new TypeError('Failed to fetch dynamically imported module: https://monisplit.com/assets/Group-Cx4FBgt_.js');

const deps = (now: number) => {
  let value: string | null = null;
  const reload = vi.fn<() => void>();
  const d: ReloadDeps = { now: () => now, get: () => value, set: (v) => { value = v; }, reload };
  return Object.assign(d, { reload });
};

describe('stale build chunk reload', () => {
  it('recognises chunk load failures across browsers, not other errors', () => {
    expect(isChunkLoadError(stale)).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('error loading dynamically imported module'))).toBe(true);
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(false);
  });

  it('reloads once, then not again within 30 seconds, then again after', () => {
    const d = deps(100_000);
    expect(reloadForNewBuild(d)).toBe(true);
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild({ ...d, now: () => 120_000 })).toBe(false);
    expect(d.reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild({ ...d, now: () => 131_000 })).toBe(true);
    expect(d.reload).toHaveBeenCalledTimes(2);
  });

  it('never reloads when the guard cannot be saved, so a broken deploy shows the error screen', () => {
    const blocked = () => { throw new Error('SecurityError'); };
    const reload = vi.fn<() => void>();
    for (let i = 0; i < 3; i++) expect(reloadForNewBuild({ now: () => 100_000, get: blocked, set: () => {}, reload })).toBe(false);
    for (let i = 0; i < 3; i++) expect(reloadForNewBuild({ now: () => 100_000, get: () => null, set: blocked, reload })).toBe(false);
    // set "succeeds" but nothing is stored (e.g. storage silently dropped)
    for (let i = 0; i < 3; i++) expect(reloadForNewBuild({ now: () => 100_000, get: () => null, set: () => {}, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('loadPage passes the module through, waits on a reload, and rethrows other errors', async () => {
    await expect(loadPage(async () => 'page', () => true)).resolves.toBe('page');
    await expect(loadPage(() => Promise.reject(new Error('boom')), () => true)).rejects.toThrow('boom');
    await expect(loadPage(() => Promise.reject(stale), () => false)).rejects.toBe(stale);
    const pending = loadPage(() => Promise.reject(stale), () => true);
    const settled = await Promise.race([pending.then(() => 'settled', () => 'settled'), new Promise((r) => setTimeout(() => r('waiting'), 20))]);
    expect(settled).toBe('waiting');
  });
});
