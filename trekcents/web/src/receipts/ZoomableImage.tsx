import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { FIT, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP, clampView, toggleZoom, zoomAt, type View } from '../../../src/domain/zoom';

/** Bill photo with wheel/pinch zoom, drag to pan, double-tap toggle, and buttons and keys for the same. */
export function ZoomableImage({ src, alt }: { src: string; alt: string }) {
  const [view, setView] = useState<View>(FIT);
  const box = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);

  const sizes = () => ({
    image: { w: img.current?.offsetWidth ?? 0, h: img.current?.offsetHeight ?? 0 },
    vp: { w: box.current?.clientWidth ?? 0, h: box.current?.clientHeight ?? 0 },
  });
  // Point relative to the box centre, which is the transform origin.
  const focusOf = (clientX: number, clientY: number) => {
    const r = box.current?.getBoundingClientRect();
    return r ? { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 } : { x: 0, y: 0 };
  };
  const zoomTo = (scale: number, focus = { x: 0, y: 0 }) => { const s = sizes(); setView(zoomAt(viewRef.current, scale, focus, s.image, s.vp)); };

  // React's onWheel is passive, so the page would scroll while zooming; attach a real listener.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = sizes();
      setView(zoomAt(viewRef.current, viewRef.current.scale * Math.exp(-e.deltaY * 0.002), focusOf(e.clientX, e.clientY), s.image, s.vp));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const spread = () => { const [a, b] = [...pointers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch.current = pointers.current.size === 2 ? spread() : null;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = sizes();
    if (pointers.current.size === 2 && pinch.current) {
      const d = spread();
      const [a, b] = [...pointers.current.values()];
      const mid = focusOf((a.x + b.x) / 2, (a.y + b.y) / 2);
      setView(zoomAt(viewRef.current, viewRef.current.scale * (d / pinch.current), mid, s.image, s.vp));
      pinch.current = d;
    } else if (pointers.current.size === 1 && viewRef.current.scale > MIN_ZOOM) {
      const v = viewRef.current;
      setView(clampView({ ...v, x: v.x + e.clientX - prev.x, y: v.y + e.clientY - prev.y }, s.image, s.vp));
    }
  };
  const onPointerEnd = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); pinch.current = null; };
  const onDoubleClick = (e: React.MouseEvent) => { const s = sizes(); setView(toggleZoom(viewRef.current, focusOf(e.clientX, e.clientY), s.image, s.vp)); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === '+' || e.key === '=') zoomTo(view.scale * ZOOM_STEP);
    else if (e.key === '-') zoomTo(view.scale / ZOOM_STEP);
    else if (e.key === '0') setView(FIT);
    else return;
    e.preventDefault();
  };

  return (
    <div className="stack" style={{ width: '100%' }}>
      <div
        ref={box}
        className="zoom-box"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDoubleClick={onDoubleClick}
        style={{ cursor: view.scale > MIN_ZOOM ? 'grab' : 'zoom-in' }}
      >
        <img ref={img} src={src} alt={alt} draggable={false} style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
      </div>
      <div role="group" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} aria-label={t('Zoom controls for the photo')}>
        <button type="button" className="btn secondary" onClick={() => zoomTo(view.scale / ZOOM_STEP)} disabled={view.scale <= MIN_ZOOM}>{t('Zoom out')}</button>
        <button type="button" className="btn secondary" onClick={() => zoomTo(view.scale * ZOOM_STEP)} disabled={view.scale >= MAX_ZOOM}>{t('Zoom in')}</button>
        <button type="button" className="btn secondary" onClick={() => setView(FIT)} disabled={view.scale === MIN_ZOOM}>{t('Fit')}</button>
      </div>
    </div>
  );
}
