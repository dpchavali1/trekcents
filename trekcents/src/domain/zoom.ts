// Pure zoom/pan maths for the bill viewer, kept apart from the component so it can be tested.
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5; // the stored photo is 2000 px, so more only blurs
export const TAP_ZOOM = 2.5;
export const ZOOM_STEP = 1.25;

export interface View { scale: number; x: number; y: number }
export interface Size { w: number; h: number }
export const FIT: View = { scale: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps the zoomed image covering the viewport: pan never exposes more than the image's own edge. */
export function clampView(v: View, image: Size, box: Size): View {
  const scale = clamp(v.scale, MIN_ZOOM, MAX_ZOOM);
  const limit = (img: number, vp: number) => Math.max(0, (img * scale - vp) / 2);
  const mx = limit(image.w, box.w), my = limit(image.h, box.h);
  return { scale, x: clamp(v.x, -mx, mx), y: clamp(v.y, -my, my) };
}

/** Zooms to `scale` keeping the point under `focus` (relative to the box centre) fixed. */
export function zoomAt(v: View, scale: number, focus: { x: number; y: number }, image: Size, box: Size): View {
  const next = clamp(scale, MIN_ZOOM, MAX_ZOOM);
  const k = next / v.scale;
  return clampView({ scale: next, x: focus.x - (focus.x - v.x) * k, y: focus.y - (focus.y - v.y) * k }, image, box);
}

/** Double-click / double-tap: back to fit when zoomed, otherwise in to TAP_ZOOM at the point. */
export function toggleZoom(v: View, focus: { x: number; y: number }, image: Size, box: Size): View {
  return v.scale > MIN_ZOOM ? FIT : zoomAt(v, TAP_ZOOM, focus, image, box);
}
