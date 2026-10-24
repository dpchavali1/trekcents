// QR modules for a link, shared by the app's "Show QR" screen and the Worker's /get page.
import { toQR } from 'toqr';

/** The QR for `text` as rows of dark (true) / light (false) modules, without the quiet zone. Error correction M. */
export function qrMatrix(text: string): boolean[][] {
  const modules = toQR(text, 0 /* ECLevel.M */);
  const n = Math.round(Math.sqrt(modules.length));
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => modules[y * n + x] !== 0));
}

/** One SVG path (unit squares) for the dark modules, offset by `margin` modules of quiet zone. */
export function qrPath(matrix: boolean[][], margin = 4): string {
  let d = '';
  matrix.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + margin} ${y + margin}h1v1h-1z`; }));
  return d;
}
