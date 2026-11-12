import { tr } from '../../i18n/index';
// Full-screen bill photo with pinch, drag and double-tap zoom. Built on PanResponder so it needs no
// gesture library and behaves the same on iOS and Android; buttons give the same zoom without gestures.
import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, PanResponder, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/ui';
import { FIT, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, clampView, toggleZoom, zoomAt, type Size, type View as ZoomView } from '../../domain/zoom';
import { useAppLock } from '../../security/AppLockGate';
import { useReduceMotion } from '../../theme/motion';
import { space } from '../../theme';

const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 10;
type Point = { x: number; y: number };

export function PhotoZoomModal({ visible, uri, label, onClose }: { visible: boolean; uri: string; label: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  // Like Sheet: a native Modal floats above the app-lock cover, so it is not presented while locked
  // and its contents are hidden during the transient privacy shield.
  const { locked, concealed } = useAppLock();
  const shield = concealed && !locked;
  const [view, setView] = useState<ZoomView>(FIT);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size | null>(null);
  const viewRef = useRef(view);
  const boxRef = useRef(box);
  const origin = useRef<Point>({ x: 0, y: 0 });
  const host = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!visible) return;
    Image.getSize(uri, (w, h) => setNatural({ w, h }), () => setNatural(null));
  }, [visible, uri]);

  // The image is drawn "contain" inside the box, so its on-screen size at 1x is the fitted size.
  const fitted = (): Size => {
    const b = boxRef.current;
    if (!natural || !b.w || !b.h) return b;
    const k = Math.min(b.w / natural.w, b.h / natural.h);
    return { w: natural.w * k, h: natural.h * k };
  };
  const fittedRef = useRef(fitted);
  // Handlers read the latest values from refs; they are synced after render, never during it.
  useEffect(() => { viewRef.current = view; boxRef.current = box; fittedRef.current = fitted; });

  const apply = (next: (v: ZoomView, image: Size, vp: Size) => ZoomView) => setView(next(viewRef.current, fittedRef.current(), boxRef.current));
  const zoomTo = (scale: number) => apply((v, image, vp) => zoomAt(v, scale, { x: 0, y: 0 }, image, vp));
  const centreOf = (p: Point): Point => ({ x: p.x - origin.current.x - boxRef.current.w / 2, y: p.y - origin.current.y - boxRef.current.h / 2 });

  const g = useRef({ spread: 0, last: { x: 0, y: 0 }, start: { x: 0, y: 0 }, moved: false, lastTap: 0 });
  const touchesOf = (e: GestureResponderEvent): Point[] => e.nativeEvent.touches.map((t) => ({ x: t.pageX, y: t.pageY }));
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  // The handlers touch refs only when a gesture fires, never during render.
  // eslint-disable-next-line react-hooks/refs
  const [responder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        const [a, b] = touchesOf(e);
        g.current.last = a ?? g.current.last;
        g.current.start = a ?? g.current.start;
        g.current.moved = false;
        g.current.spread = b ? dist(a, b) : 0;
      },
      onPanResponderMove: (e) => {
        const [a, b] = touchesOf(e);
        if (!a) return;
        if (b) {
          const d = dist(a, b);
          if (g.current.spread) apply((v, image, vp) => zoomAt(v, v.scale * (d / g.current.spread), centreOf(mid(a, b)), image, vp));
          g.current.spread = d;
          g.current.moved = true;
        } else {
          g.current.spread = 0;
          if (dist(a, g.current.start) > TAP_SLOP) g.current.moved = true;
          const dx = a.x - g.current.last.x, dy = a.y - g.current.last.y;
          if (viewRef.current.scale > MIN_ZOOM) apply((v, image, vp) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, image, vp));
        }
        g.current.last = a;
      },
      onPanResponderRelease: (e) => {
        if (g.current.moved) return;
        const now = Date.now();
        if (now - g.current.lastTap < DOUBLE_TAP_MS) {
          g.current.lastTap = 0;
          const p = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
          apply((v, image, vp) => toggleZoom(v, centreOf(p), image, vp));
        } else g.current.lastTap = now;
      },
    }),
  );

  const bottom = insets.bottom + 12;
  return (
    <Modal visible={visible && !locked} animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#000', display: shield ? 'none' : 'flex' }} accessibilityViewIsModal importantForAccessibility={shield ? 'no-hide-descendants' : 'auto'}>
        <View
          ref={host}
          testID="photo-zoom-box"
          style={{ flex: 1, overflow: 'hidden', marginTop: insets.top }}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout;
            setBox({ w: width, h: height });
            host.current?.measureInWindow?.((x, y) => { origin.current = { x, y }; });
          }}
          {...responder.panHandlers}
        >
          <Image
            testID="photo-zoom-image"
            source={{ uri }}
            accessibilityLabel={label}
            resizeMode="contain"
            style={{ width: '100%', height: '100%', transform: [{ translateX: view.x }, { translateY: view.y }, { scale: view.scale }] }}
          />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center', paddingTop: space.md, paddingHorizontal: space.lg, paddingBottom: bottom }}>
          <Button title={tr("Zoom out")} tone="secondary" onPress={() => zoomTo(viewRef.current.scale / ZOOM_STEP)} disabled={view.scale <= MIN_ZOOM} testID="photo-zoom-out" />
          <Button title={tr("Zoom in")} tone="secondary" onPress={() => zoomTo(viewRef.current.scale * ZOOM_STEP)} disabled={view.scale >= MAX_ZOOM} testID="photo-zoom-in" />
          <Button title={tr("Fit")} tone="secondary" onPress={() => setView(FIT)} disabled={view.scale === MIN_ZOOM} testID="photo-zoom-fit" />
          <Button title={tr("Close photo")} onPress={onClose} testID="photo-zoom-close" />
        </View>
      </View>
    </Modal>
  );
}
