import { useCallback, useSyncExternalStore } from 'react';
import type { FeedHealth, FeedStatus } from '../../data/feedHealth';

/** A read-only, account-scoped incoming-feed status; updates without rerendering unrelated screens. */
export function useFeedFreshness(health: FeedHealth, groupId: string | null): FeedStatus {
  const getSnapshot = useCallback(
    () => groupId === null ? health.getListing() : health.getGroup(groupId),
    [health, groupId],
  );
  return useSyncExternalStore(health.subscribe, getSnapshot, getSnapshot);
}
