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
