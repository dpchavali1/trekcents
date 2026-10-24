import { qrMatrix, qrPath } from '../src/qrMatrix';

test('qrMatrix is a square QR with the three finder patterns, and qrPath offsets by the quiet zone', () => {
  const m = qrMatrix('https://monisplit.com/get');
  expect(m.length).toBe(25); // version 2 at error correction M
  expect(m.every((row) => row.length === 25)).toBe(true);
  const finder = (x: number, y: number) => [0, 6].every((i) => m[y][x + i] && m[y + i][x]) && m[y + 1][x + 1] === false && m[y + 3][x + 3];
  expect(finder(0, 0) && finder(18, 0) && finder(0, 18)).toBe(true);
  expect(qrPath(m).startsWith('M4 4h1v1h-1z')).toBe(true);
});
