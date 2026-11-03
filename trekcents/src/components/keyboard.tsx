// Keyboard handling shared by every screen with a text input. Edge-to-edge Android doesn't resize the window for
// the keyboard (adjustResize has no effect), so screens read its height and make room themselves.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, ScrollView, View, type FlatListProps, type ScrollViewProps } from 'react-native';

export type ViewInstance = React.ComponentRef<typeof View>;

export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return height;
}

type Reveal = (node: ViewInstance | null) => void;
const RevealContext = createContext<Reveal | null>(null);

// Lets a Field scroll itself into view when focused. Null outside a KeyboardAwareScroll.
export const useReveal = () => useContext(RevealContext);

type Measurable = { measureInWindow: ViewInstance['measureInWindow'] };

// Scrolls a focused node clear of the scroller's viewport edges. `scrollTo` takes an absolute offset.
function useRevealIn(scroller: React.RefObject<Measurable | null>, scrollTo: (y: number) => void) {
  const offset = useRef(0);
  const reveal = useCallback<Reveal>((node) => {
    // Wait for the keyboard to finish opening and the viewport to settle before measuring.
    setTimeout(() => {
      const view = scroller.current;
      if (!node || !view) return;
      node.measureInWindow((_x, y, _w, h) => {
        view.measureInWindow((_sx, sy, _sw, sh) => {
          const margin = 12;
          const overBottom = y + h - (sy + sh - margin);
          const overTop = sy + margin - y;
          if (overBottom > 0) scrollTo(offset.current + overBottom);
          else if (overTop > 0) scrollTo(Math.max(0, offset.current - overTop));
        });
      });
    }, 250);
  }, [scroller, scrollTo]);
  const track = useCallback((y: number) => { offset.current = y; }, []);
  return { track, reveal };
}

// A ScrollView that scrolls a focused Field clear of the edges of its own viewport. Pair it with bottom
// padding or a lifted container (useKeyboardHeight) so the viewport ends above the keyboard.
export function KeyboardAwareScroll({ children, onScroll, ...props }: ScrollViewProps) {
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollTo = useCallback((y: number) => scroller.current?.scrollTo({ y, animated: true }), []);
  const { track, reveal } = useRevealIn(scroller, scrollTo);
  return (
    <RevealContext.Provider value={reveal}>
      <ScrollView
        ref={scroller}
        scrollEventThrottle={16}
        onScroll={(e) => { track(e.nativeEvent.contentOffset.y); onScroll?.(e); }}
        {...props}
      >
        {children}
      </ScrollView>
    </RevealContext.Provider>
  );
}

// The same, as a FlatList: for screens whose bulk is one long list of rows, so only the rows near the viewport
// are mounted. Fields in the header or footer reveal themselves exactly as in KeyboardAwareScroll.
export function KeyboardAwareList<T>({ onScroll, ...props }: FlatListProps<T>) {
  const list = useRef<FlatList<T>>(null);
  // FlatList itself has no measureInWindow; its scroll responder (the native ScrollView) does.
  const viewport = useMemo<React.RefObject<Measurable>>(() => ({
    current: {
      measureInWindow: (cb) => (list.current?.getNativeScrollRef() as Measurable | null | undefined)?.measureInWindow(cb),
    },
  }), []);
  const scrollTo = useCallback((offset: number) => list.current?.scrollToOffset({ offset, animated: true }), []);
  const { track, reveal } = useRevealIn(viewport, scrollTo);
  return (
    <RevealContext.Provider value={reveal}>
      <FlatList
        ref={list}
        scrollEventThrottle={16}
        onScroll={(e) => { track(e.nativeEvent.contentOffset.y); onScroll?.(e); }}
        {...props}
      />
    </RevealContext.Provider>
  );
}
