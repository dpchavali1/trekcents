import { mergeLayoutRows } from '../../src/share/rows';

test('merges visual OCR fragments into top-to-bottom transaction rows', () => {
  expect(mergeLayoutRows([
    { text: '$22.18', left: 300, top: 10, width: 70, height: 20 },
    { text: 'Uber', left: 10, top: 12, width: 100, height: 18 },
    { text: '$8.40', left: 300, top: 50, width: 60, height: 20 },
    { text: 'Starbucks', left: 10, top: 48, width: 120, height: 20 },
  ])).toEqual(['Uber  $22.18', 'Starbucks  $8.40']);
});

test('works with normalized Vision coordinates and ignores malformed lines', () => {
  expect(mergeLayoutRows([
    { text: 'Costco', left: 0.05, top: 0.2, width: 0.3, height: 0.03 },
    { text: '$61.20', left: 0.75, top: 0.201, width: 0.15, height: 0.03 },
    { text: ' ', left: 0.1, top: 0.4, width: 0.1, height: 0.03 },
    { text: 'bad', left: 0.1, top: Number.NaN, width: 0.1, height: 0.03 },
  ])).toEqual(['Costco  $61.20']);
});
