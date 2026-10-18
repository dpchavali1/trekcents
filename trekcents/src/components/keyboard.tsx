// Keyboard handling shared by every screen with a text input. Edge-to-edge Android doesn't resize the window for
// the keyboard (adjustResize has no effect), so screens read its height and make room themselves.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, View, type ScrollViewProps } from 'react-native';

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

// A ScrollView that scrolls a focused Field clear of the edges of its own viewport. Pair it with bottom
// padding or a lifted container (useKeyboardHeight) so the viewport ends above the keyboard.
export function KeyboardAwareScroll({ children, onScroll, ...props }: ScrollViewProps) {
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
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
          if (overBottom > 0) scroller.current?.scrollTo({ y: offset.current + overBottom, animated: true });
          else if (overTop > 0) scroller.current?.scrollTo({ y: Math.max(0, offset.current - overTop), animated: true });
        });
      });
    }, 250);
  }, []);
  return (
    <RevealContext.Provider value={reveal}>
      <ScrollView
        ref={scroller}
        scrollEventThrottle={16}
        onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; onScroll?.(e); }}
        {...props}
      >
        {children}
      </ScrollView>
    </RevealContext.Provider>
  );
}
