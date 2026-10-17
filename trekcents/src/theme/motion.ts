// Motion stays small (press-scale, expand) and switches off when the phone's
// "reduce motion" setting is on.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, LayoutAnimation } from 'react-native';

export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then((v) => live && setReduce(v)).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduce);
    return () => { live = false; sub?.remove(); };
  }, []);
  return reduce;
}

// Animates the next layout change (e.g. a section opening) unless motion is reduced.
export function animateNextLayout(reduce: boolean) {
  if (!reduce) LayoutAnimation.configureNext(LayoutAnimation.create(180, 'easeInEaseOut', 'opacity'));
}

/** Ids in `current` that were not in `known`. With no baseline yet (the first render) nothing is fresh, so a loaded list never animates in. */
export function freshIds(known: ReadonlySet<string> | null, current: readonly string[]): Set<string> {
  return known ? new Set(current.filter((id) => !known.has(id))) : new Set();
}

/** Ids that appeared since the previous render of the list; the first render is the baseline. */
export function useFreshIds(ids: readonly string[]): ReadonlySet<string> {
  const known = useRef<Set<string> | null>(null);
  const fresh = freshIds(known.current, ids);
  useEffect(() => {
    known.current = new Set(ids);
  });
  return fresh;
}
