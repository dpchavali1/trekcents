// Motion stays small (press-scale, expand) and switches off when the phone's
// "reduce motion" setting is on.
import { useEffect, useState } from 'react';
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

/** Ids that appeared in the latest change to the list; the first render is the baseline, so nothing is fresh until the list changes. */
export function useFreshIds(ids: readonly string[]): ReadonlySet<string> {
  const key = ids.join('\u0000');
  const [state, setState] = useState<{ key: string; now: ReadonlySet<string>; before: ReadonlySet<string> | null }>(() => ({ key, now: new Set(ids), before: null }));
  if (state.key !== key) setState({ key, now: new Set(ids), before: state.now }); // adjusting state while rendering, as React documents
  return freshIds(state.before, ids);
}
