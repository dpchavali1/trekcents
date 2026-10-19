// Fallback for tall screenshots (a ride receipt is ~1080x5500): when one pass over the whole image times
// out or reads nothing useful, it is read again in overlapping horizontal bands. Pure planning and merging
// only; the native crop lives in src/data/ocrImage.ts.

export interface TileRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

const MIN_ASPECT_FOR_TILES = 2.5;
const TILE_ASPECT = 2; // band height as a multiple of the width
const OVERLAP_ASPECT = 0.25; // so a line cut by one band is whole in the next
const MAX_TILES = 8;

/** Bands covering the image top to bottom, or [] when the image is not tall enough to benefit. */
export function planTiles(width: number, height: number): TileRect[] {
  if (!(width > 0) || !(height > 0) || height / width < MIN_ASPECT_FOR_TILES) return [];
  const overlap = Math.round(width * OVERLAP_ASPECT);
  let tileH = Math.round(width * TILE_ASPECT);
  // Past ~14.5x the width, MAX_TILES nominal bands leave a gap; make the bands taller instead of skipping the middle.
  if (height > tileH + (MAX_TILES - 1) * (tileH - overlap)) tileH = Math.ceil((height + (MAX_TILES - 1) * overlap) / MAX_TILES);
  const step = tileH - overlap;
  const out: TileRect[] = [];
  for (let y = 0; y + tileH < height && out.length < MAX_TILES - 1; y += step) out.push({ originX: 0, originY: y, width, height: tileH });
  // The last band is aligned to the bottom so the total or footer is never clipped.
  out.push({ originX: 0, originY: Math.max(0, height - tileH), width, height: Math.min(tileH, height) });
  return out;
}

/** Joins per-band lines, dropping the lines a band repeats from the overlap with the previous one. */
export function mergeTileLines(bands: string[][]): string[] {
  const out: string[] = [];
  for (const lines of bands) {
    const max = Math.min(lines.length, out.length, 12);
    let drop = 0;
    for (let k = max; k > 0; k--) {
      if (out.slice(out.length - k).every((l, i) => l === lines[i])) {
        drop = k;
        break;
      }
    }
    out.push(...lines.slice(drop));
  }
  return out;
}
