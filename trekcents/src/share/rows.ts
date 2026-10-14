import type { RecognizedLine } from './ocr';

/**
 * Merge OCR lines that sit on the same visual row, then order each row left-to-right.
 * Coordinates may be normalized fractions (iOS Vision) or image-space pixels (Android ML Kit);
 * only relative vertical overlap is used.
 */
export function mergeLayoutRows(layout: readonly RecognizedLine[]): string[] {
  const rows: { centre: number; height: number; parts: RecognizedLine[] }[] = [];
  for (const line of layout) {
    if (!line || typeof line.text !== 'string' || !Number.isFinite(line.top) || !Number.isFinite(line.height)) continue;
    const centre = line.top + line.height / 2;
    const row = rows.find((r) => Math.abs(r.centre - centre) < Math.max(r.height, line.height) / 2);
    if (row) {
      row.parts.push(line);
      // Running average keeps the row stable when adjacent fragments differ slightly in height.
      row.centre = (row.centre * (row.parts.length - 1) + centre) / row.parts.length;
      row.height = Math.max(row.height, line.height);
    } else {
      rows.push({ centre, height: line.height, parts: [line] });
    }
  }
  return rows
    .sort((a, b) => a.centre - b.centre)
    .map((r) =>
      r.parts
        .sort((a, b) => a.left - b.left)
        .map((p) => p.text.trim())
        .filter(Boolean)
        .join('  '),
    )
    .filter(Boolean);
}
