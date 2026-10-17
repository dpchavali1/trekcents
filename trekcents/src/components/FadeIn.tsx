// Restrained motion (spec 4.11): a short fade, no movement. Both switch off with the phone's "reduce motion" setting.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { useReduceMotion } from '../theme/motion';

const FADE_MS = 180;

/** Fades its children in once when mounted with `animate`; otherwise (or with reduced motion) it is a plain wrapper. */
export function FadeIn({ animate, style, children }: { animate: boolean; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const reduce = useReduceMotion();
  const run = animate && !reduce;
  const [opacity] = useState(() => new Animated.Value(run ? 0 : 1));
  useEffect(() => {
    if (run) Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

/** Briefly dims and restores its children whenever `value` changes after the first render, so a changed balance is noticed without movement. */
export function FadeOnChange({ value, style, children }: { value: unknown; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const reduce = useReduceMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; } // the first value is not a change
    if (reduce) return;
    opacity.setValue(0.35);
    Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}
