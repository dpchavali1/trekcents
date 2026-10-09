// Runs `before` once, just ahead of a command's first write (a `DB.batch`, or an R2 delete): the moment a
// concurrent request commits between the command's reads and its writes. Lets a test pin down an interleaving
// that real traffic only hits by luck.
export function raceBeforeWrite<E extends { DB: D1Database; RECEIPTS: R2Bucket }>(e: E, before: () => Promise<unknown>): E {
  let fired = false;
  const once = async () => { if (!fired) { fired = true; await before(); } };
  const wrap = <T extends object>(target: T, key: keyof T) => new Proxy(target, {
    get(t, k) {
      const v = Reflect.get(t, k);
      if (typeof v !== 'function') return v;
      if (k !== key) return v.bind(t);
      return async (...args: unknown[]) => { await once(); return v.apply(t, args); };
    },
  });
  return { ...e, DB: wrap(e.DB, 'batch'), RECEIPTS: wrap(e.RECEIPTS, 'delete') };
}
