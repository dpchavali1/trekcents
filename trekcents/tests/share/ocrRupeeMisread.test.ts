import { parseSharedText } from '../../src/share/parser';
import { repairOcrText } from '../../src/share/ocr';

// A trimmed Uber India ride receipt as read from a screenshot; `sym` is what the recognizer made of ₹.
const uber = (sym: string) =>
  ['Receipt', 'Uber', 'Dec 22, 2025, 1:00 PM', 'Thanks for riding,', 'Siva', 'Total', 'Suggested fare', `${sym}217.06`, `${sym}217.06`,
    'Payments', 'Cash', '12/22/25 1:43 PM', `${sym}217.06`, 'No GST is being recovered by Uber', 'Trip details', 'Uber Go', 'Hyderabad, Telangana 500038, India'].join('\n');

describe('rupee sign misread on Indian receipts', () => {
  it.each(['₹', '₴', '·', '?', 'Z', 'T'])('reads the total when ₹ comes out as %j', (sym) => {
    const p = parseSharedText(repairOcrText(uber(sym)), 'c', 1, { sourceKind: 'IMAGE' });
    expect(p.amountText).toBe('217.06');
    expect(p.currencyCode).toBe('INR');
  });

  it('leaves a non-Indian text alone', () => {
    expect(repairOcrText('Total\nT217.06\nLondon')).toBe('Total\nT217.06\nLondon');
  });

  it('never turns South African rand into rupees', () => {
    const rand = 'Payment successful\nZAR\nR1,850.00\nSouth Africa';
    expect(repairOcrText(rand)).toBe(rand);
  });

  it('does not touch glyphs that are not directly before a two-decimal amount', () => {
    const t = 'Hyderabad GST\nOrder ?12\nZ 5\nTotal 217.06';
    expect(repairOcrText(t)).toBe(t);
  });
});
