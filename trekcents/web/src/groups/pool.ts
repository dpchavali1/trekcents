/** How many groups load at once on Home and My spending, so a large account does not burst every request together. */
export const GROUP_LOAD_CONCURRENCY = 4;

const aborted = () => new DOMException('Aborted', 'AbortError');

/** Like Promise.all over `items.map(fn)`, but at most `limit` run at once; results keep the input order. Once `signal`
 * aborts no new item starts and the whole call rejects; the first failure also stops new items and rejects. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      if (signal?.aborted) throw aborted();
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { failed = true; throw e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  if (signal?.aborted) throw aborted();
  return out;
}
