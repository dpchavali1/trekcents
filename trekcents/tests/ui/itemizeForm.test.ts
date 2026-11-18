// Split by item (roadmap F3): typed item rows and charges become an EXACT split plus the amount, the draft is built
// from a parsed receipt, and the printed total is checked against what the rows add up to.
import { computeDraft, draftFromReceipt, emptyItemDraft, pickedCharges, pickedTotalMinor, type ItemDraft } from '../../src/features/expenses/itemizeForm';
import { parseReceiptItems } from '../../src/share/receiptItems';

const row = (key: string, name: string, amountText: string, ids: string[] | null) => ({ key, name, amountText, ids });
const draft = (patch: Partial<ItemDraft>): ItemDraft => ({ ...emptyItemDraft(), ...patch });
const everyone = ['priya', 'ravi', 'siva'];

test('the spec example becomes the amount and an EXACT split', () => {
  const d = draft({
    items: [row('1', 'Pizza', '18', ['ravi', 'siva']), row('2', 'Pasta', '16', ['ravi']), row('3', 'Beer', '8', ['siva']), row('4', 'Dessert', '7.00', ['priya'])],
    extras: { TAX: { amountText: '4.20', equal: false }, SERVICE: { amountText: '', equal: false }, TIP: { amountText: '10', equal: false }, DISCOUNT: { amountText: '', equal: false } },
  });
  const r = computeDraft(d, everyone, 'USD');
  expect(r).toEqual({
    ok: true,
    totalMinor: 6320,
    mismatchMinor: 0,
    subtotalMismatchMinor: 0,
    mismatchKey: '0|0',
    needsCheck: false,
    patch: { amountText: '63.20', shareMode: 'EXACT', shareTexts: { priya: '9.03', ravi: '32.24', siva: '21.93' }, splitIds: null },
  });
});

test('"Everyone" on an item means everyone in the split list; an equal tip is split among people with items', () => {
  const d = draft({
    items: [row('1', 'Snacks', '30', null), row('2', 'Wine', '20', ['ravi'])],
    extras: { ...emptyItemDraft().extras, TIP: { amountText: '3', equal: true } },
  });
  const r = computeDraft(d, everyone, 'USD');
  expect(r.ok && r.patch.shareTexts).toEqual({ priya: '11.00', ravi: '31.00', siva: '11.00' });
});

test('a discount is typed as a positive number and taken off', () => {
  const d = draft({ items: [row('1', 'A', '80', ['ravi']), row('2', 'B', '20', ['siva'])], extras: { ...emptyItemDraft().extras, DISCOUNT: { amountText: '10', equal: false } } });
  const r = computeDraft(d, everyone, 'USD');
  expect(r.ok && r.patch).toMatchObject({ amountText: '90.00', shareTexts: { ravi: '72.00', siva: '18.00' } });
});

test('problems point at the row', () => {
  expect(computeDraft(draft({ items: [] }), everyone, 'USD')).toEqual({ ok: false, error: 'NO_ITEMS' });
  expect(computeDraft(draft({ items: [row('1', 'A', 'abc', ['ravi'])] }), everyone, 'USD')).toEqual({ ok: false, error: 'BAD_AMOUNT', rowKey: '1' });
  expect(computeDraft(draft({ items: [row('1', 'A', '5', [])] }), everyone, 'USD')).toEqual({ ok: false, error: 'UNASSIGNED', rowKey: '1' });
  expect(computeDraft(draft({ items: [row('1', 'A', '5', ['ravi'])], extras: { ...emptyItemDraft().extras, TAX: { amountText: '1.234', equal: false } } }), everyone, 'USD'))
    .toEqual({ ok: false, error: 'BAD_AMOUNT', extra: 'TAX' });
  // A blank row with no name and no amount is ignored, so an empty "add item" row never blocks saving.
  expect(computeDraft(draft({ items: [row('1', 'A', '5', ['ravi']), row('2', '', '', [])] }), everyone, 'USD').ok).toBe(true);
});

test('a parsed receipt fills the rows, shared by everyone, with charges summed per kind and the printed total kept', () => {
  const parsed = parseReceiptItems(['CAFE', '2 x Dosa 180.00', 'Coffee 120.00', 'CGST 2.5% 7.50', 'SGST 2.5% 7.50', 'Total 320.00'], 'INR')!;
  const d = draftFromReceipt(parsed, 'INR');
  expect(d.items.map(({ name, amountText, ids }) => ({ name, amountText, ids }))).toEqual([
    { name: '2 × Dosa', amountText: '180.00', ids: null },
    { name: 'Coffee', amountText: '120.00', ids: null },
  ]);
  expect(d.extras.TAX.amountText).toBe('15.00');
  expect(d.printedTotalMinor).toBe(32000);
  const r = computeDraft({ ...d, items: d.items.map((i) => ({ ...i, ids: null })) }, ['a', 'b'], 'INR');
  expect(r.ok && r.mismatchMinor).toBe(500); // 320 printed, 315 from the rows
});

test('a custom tip is typed per person, must add up to the tip, and leaves items and tax alone', () => {
  const items = [row('1', 'A', '60', ['ravi']), row('2', 'B', '40', ['siva'])];
  const ok = computeDraft(draft({ items, extras: { ...emptyItemDraft().extras, TIP: { amountText: '10', equal: false, custom: true, customTexts: { ravi: '2', siva: '8' } } } }), everyone, 'USD');
  expect(ok.ok && ok.patch.shareTexts).toEqual({ ravi: '62.00', siva: '48.00' });
  const bad = computeDraft(draft({ items, extras: { ...emptyItemDraft().extras, TIP: { amountText: '10', equal: false, custom: true, customTexts: { ravi: '2', siva: '7' } } } }), everyone, 'USD');
  expect(bad).toEqual({ ok: false, error: 'BAD_EXTRA' });
  const typo = computeDraft(draft({ items, extras: { ...emptyItemDraft().extras, TIP: { amountText: '10', equal: false, custom: true, customTexts: { ravi: 'x' } } } }), everyone, 'USD');
  expect(typo).toEqual({ ok: false, error: 'BAD_AMOUNT', extra: 'TIP' });
});

test('tax and tip can each be proportional or equal independently', () => {
  const items = [row('1', 'A', '90', ['ravi']), row('2', 'B', '10', ['siva'])];
  const r = computeDraft(draft({ items, extras: { ...emptyItemDraft().extras, TAX: { amountText: '10', equal: false }, TIP: { amountText: '10', equal: true } } }), everyone, 'USD');
  expect(r.ok && r.patch.shareTexts).toEqual({ ravi: '104.00', siva: '16.00' });
});

// PR-06: the printed subtotal / total are checked before the split can be applied.
describe('receipt consistency check', () => {
  const items = [row('1', 'Pizza', '20', ['ravi']), row('2', 'Pasta', '10', ['siva'])];
  const tax = { ...emptyItemDraft().extras, TAX: { amountText: '3', equal: false } };

  test('numbers that agree need no check', () => {
    const r = computeDraft(draft({ items, extras: tax, printedSubtotalMinor: 3000, printedTotalMinor: 3300 }), everyone, 'USD');
    expect(r.ok && r.needsCheck).toBe(false);
  });

  test('a missed item shows as a subtotal mismatch and needs a check', () => {
    const r = computeDraft(draft({ items, extras: tax, printedSubtotalMinor: 3800, printedTotalMinor: 4100 }), everyone, 'USD');
    expect(r.ok && [r.subtotalMismatchMinor, r.mismatchMinor, r.needsCheck]).toEqual([800, 800, true]);
  });

  test('a tax-inclusive receipt (total equals subtotal, no tax line) agrees', () => {
    const r = computeDraft(draft({ items, printedSubtotalMinor: 3000, printedTotalMinor: 3000 }), everyone, 'USD');
    expect(r.ok && r.needsCheck).toBe(false);
  });

  test('a one-cent rounding gap is still flagged, not silently accepted', () => {
    const r = computeDraft(draft({ items, extras: tax, printedSubtotalMinor: 3000, printedTotalMinor: 3301 }), everyone, 'USD');
    expect(r.ok && [r.mismatchMinor, r.needsCheck]).toEqual([1, true]);
  });

  test('continue anyway clears the check only for those numbers', () => {
    const base = draft({ items, extras: tax, printedSubtotalMinor: 3800, printedTotalMinor: 4100 });
    const first = computeDraft(base, everyone, 'USD');
    if (!first.ok) throw new Error('expected ok');
    const accepted = { ...base, acceptedMismatch: first.mismatchKey };
    expect(computeDraft(accepted, everyone, 'USD')).toMatchObject({ ok: true, needsCheck: false });
    const edited = { ...accepted, items: [row('1', 'Pizza', '21', ['ravi']), items[1]] };
    expect(computeDraft(edited, everyone, 'USD')).toMatchObject({ ok: true, needsCheck: true });
  });

  test('a draft without printed numbers is never held up', () => {
    const r = computeDraft(draft({ items }), everyone, 'USD');
    expect(r.ok && r.needsCheck).toBe(false);
  });
});

test('ticked items after a scan: their prices plus their share of tax, service and tip, less their share of a discount', () => {
  const parsed = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Tip 5.00', 'Discount -4.00', 'Total 111.00'], 'USD')!;
  expect(pickedTotalMinor(parsed)).toBe(11100);
  expect(pickedTotalMinor(parsed, [true, true])).toBe(11100);
  // Beer left out: 60 + 60% of 10 tax + 60% of 5 tip - 60% of 4 discount.
  expect(pickedCharges(parsed, [true, false])).toEqual({ TAX: 600, SERVICE: 0, TIP: 300, DISCOUNT: 240 });
  expect(pickedTotalMinor(parsed, [true, false])).toBe(6000 + 600 + 300 - 240);
  expect(pickedTotalMinor(parsed, [false, false])).toBe(0);
});

test('the ticked items become a By item draft with their share of the charges and no printed total to check', () => {
  const parsed = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 110.00'], 'USD')!;
  const d = draftFromReceipt(parsed, 'USD', [true, false]);
  expect(d.items.map(({ name, ids }) => ({ name, ids }))).toEqual([{ name: 'Pizza', ids: null }]);
  expect(d.extras.TAX.amountText).toBe('6.00');
  expect(d.printedTotalMinor).toBeNull();
  const r = computeDraft(d, everyone, 'USD');
  expect(r.ok && r.patch.amountText).toBe('66.00');
  expect(r.ok && r.needsCheck).toBe(false);
});
