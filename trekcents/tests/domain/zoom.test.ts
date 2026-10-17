import { FIT, MAX_ZOOM, TAP_ZOOM, clampView, toggleZoom, zoomAt } from '../../src/domain/zoom';

const image = { w: 400, h: 600 }, box = { w: 400, h: 500 };

describe('zoom maths', () => {
  it('clamps scale to 1..5', () => {
    expect(clampView({ scale: 9, x: 0, y: 0 }, image, box).scale).toBe(MAX_ZOOM);
    expect(clampView({ scale: 0.2, x: 0, y: 0 }, image, box).scale).toBe(1);
  });
  it('limits pan to the image edge, and not at all when it fits', () => {
    expect(clampView({ scale: 2, x: 999, y: -999 }, image, box)).toEqual({ scale: 2, x: 200, y: -350 });
    expect(clampView({ scale: 1, x: 50, y: 50 }, { w: 300, h: 400 }, box)).toEqual({ scale: 1, x: 0, y: 0 });
  });
  it('keeps the point under the focus fixed while zooming', () => {
    const v = zoomAt(FIT, 2, { x: 100, y: 0 }, image, box);
    expect(v).toEqual({ scale: 2, x: -100, y: 0 });
  });
  it('double-tap toggles between fit and TAP_ZOOM', () => {
    const zoomed = toggleZoom(FIT, { x: 0, y: 0 }, image, box);
    expect(zoomed.scale).toBe(TAP_ZOOM);
    expect(toggleZoom(zoomed, { x: 0, y: 0 }, image, box)).toEqual(FIT);
  });
});
