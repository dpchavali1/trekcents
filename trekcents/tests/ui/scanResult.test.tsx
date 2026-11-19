// "Scan bill" result: a printed total that adds up is the bill total; an amount the reader had to guess (no
// total line, or a total its subtotal and charges do not reach) is shown as a possible amount to check.
import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { ScanResult } from '../../src/features/expenses/ScanResult';
import { billFromLines } from '../../src/features/expenses/useBillTotal';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../src/share/ocrNative', () => ({ nativeTextRecognizer: null }));

describe('billFromLines', () => {
  it('a printed total that adds up is not a guess', () => {
    expect(billFromLines(['CAFE', 'Subtotal 10.00', 'Tax 1.00', 'Total 11.00'], 'USD', true)).toEqual({ minor: 1100, guessed: false });
  });
  it('an amount found without a total line is a guess, and only when scanning', () => {
    expect(billFromLines(['Paid to Cafe', '$12.50'], 'USD', true)).toEqual({ minor: 1250, guessed: true });
    expect(billFromLines(['Paid to Cafe', '$12.50'], 'USD', false)).toEqual({ minor: null, guessed: false });
  });
  it('a total its parts do not reach is a guess', () => {
    expect(billFromLines(['CAFE', 'Subtotal 100.00', 'Tax 10.00', 'Total 11.00'], 'USD', true)).toEqual({ minor: 1100, guessed: true });
  });
  it('nothing read is no amount', () => {
    expect(billFromLines([], 'USD', true)).toEqual({ minor: null, guessed: false });
  });
});

const check = (minor: number | null, guessed: boolean) => ({ checking: false, minor, guessed, onKeep: () => {} });

test('a confirmed total is labelled as the bill total', async () => {
  await render(<ScanResult check={check(1100, false)} currency="USD" onChoose={() => {}} />);
  expect(screen.getByText(/^Bill total: .*11\.00/)).toBeTruthy();
  expect(screen.queryByText(/Possible amount/)).toBeNull();
});

test('a guessed amount is labelled as possible, with a prompt to check it', async () => {
  await render(<ScanResult check={check(1250, true)} currency="USD" onChoose={() => {}} />);
  expect(screen.getByText(/^Possible amount: .*12\.50.*check it against the bill/)).toBeTruthy();
  expect(screen.queryByText(/Bill total/)).toBeNull();
  expect(screen.getByTestId('scan-use-attach')).toBeTruthy();
});

describe('ticking the shared items', () => {
  const { fireEvent } = require('@testing-library/react-native');
  const { parseReceiptItems } = require('../../src/share/receiptItems');
  const receipt = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 110.00'], 'USD');
  const items = { state: 'found' as const, receipt };

  test('every item starts ticked and the bill total is used', async () => {
    const onChoose = jest.fn();
    await render(<ScanResult check={check(11000, false)} currency="USD" items={items} onChoose={onChoose} />);
    expect(screen.getByText('Which items are you sharing?')).toBeTruthy();
    expect(screen.getByText('All 2 items')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scan-use-attach'));
    expect(onChoose).toHaveBeenCalledWith('110.00', true, expect.stringMatching(/110\.00/));
  });

  test('unticking an item leaves it and its share of tax out', async () => {
    const onChoose = jest.fn();
    await render(<ScanResult check={check(11000, false)} currency="USD" items={items} onChoose={onChoose} />);
    await fireEvent.press(screen.getByTestId('scan-item-1'));
    expect(screen.getByText('1 of 2 items')).toBeTruthy();
    expect(screen.getByTestId('scan-items-total')).toHaveTextContent(/66\.00/);
    await fireEvent.press(screen.getByTestId('scan-use-only'));
    expect(onChoose).toHaveBeenCalledWith('66.00', false, expect.stringMatching(/66\.00/));
  });

  test('nothing ticked offers no amount to use', async () => {
    await render(<ScanResult check={check(11000, false)} currency="USD" items={items} onChoose={() => {}} />);
    await fireEvent.press(screen.getByTestId('scan-items-all'));
    expect(screen.getByText('Tick at least one item, or discard the photo.')).toBeTruthy();
    expect(screen.queryByTestId('scan-use-attach')).toBeNull();
  });

  test('"Who had what?" hands over only the ticked items, shared by everyone', async () => {
    const onItemize = jest.fn();
    await render(<ScanResult check={check(11000, false)} currency="USD" items={items} onChoose={() => {}} onItemize={onItemize} />);
    await fireEvent.press(screen.getByTestId('scan-item-0'));
    await fireEvent.press(screen.getByTestId('scan-itemize'));
    const [draft, amount] = onItemize.mock.calls[0];
    expect(draft.items.map((i: { name: string; ids: unknown }) => [i.name, i.ids])).toEqual([['Beer', null]]);
    expect(amount).toBe('44.00');
  });

  test('while items are still being read, the total buttons stay usable', async () => {
    await render(<ScanResult check={check(11000, false)} currency="USD" items={{ state: 'reading' }} onChoose={() => {}} />);
    expect(screen.getByTestId('scan-items-reading')).toBeTruthy();
    expect(screen.getByTestId('scan-use-attach')).toBeTruthy();
  });
});

describe('which item reads are offered', () => {
  const { parseReceiptItems } = require('../../src/share/receiptItems');
  const { restOf } = require('../../src/features/expenses/useBillItems');
  test('a few lines covering under half the bill are not offered', () => {
    const r = parseReceiptItems(['MARKET', '1.00 lb. / 1.14 3.25', '3.10 lb. @ 1.00 lb. / 1.24 3.84', 'TOTAL 31.54'], 'USD');
    expect(restOf(r, 3154)).toBeNull();
  });
  test('items and tax that reach the total leave nothing over', () => {
    const r = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 110.00'], 'USD');
    expect(restOf(r, 11000)).toBe(0);
  });
  test('items covering most of the bill leave the rest; items over the bill are not offered', () => {
    const r = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Total 100.00'], 'USD');
    expect(restOf(r, 12500)).toBe(2500);
    expect(restOf(r, 9000)).toBeNull();
  });
  test('the partial note tells the user why only the total is shown', async () => {
    await render(<ScanResult check={check(3154, false)} currency="USD" items={{ state: 'partial' }} onChoose={() => {}} />);
    expect(screen.getByTestId('scan-items-partial')).toBeTruthy();
    expect(screen.queryByText('Which items are you sharing?')).toBeNull();
  });
});

describe('the picked-items summary and a long bill', () => {
  const { fireEvent } = require('@testing-library/react-native');
  const { parseReceiptItems } = require('../../src/share/receiptItems');

  test('charges and a discount are broken out, and follow the ticked items', async () => {
    const receipt = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Tip 5.00', 'Discount -4.00', 'Total 111.00'], 'USD');
    await render(<ScanResult check={check(11100, false)} currency="USD" items={{ state: 'found', receipt }} onChoose={() => {}} />);
    expect(screen.getByTestId('scan-items-charges')).toHaveTextContent(/15\.00/);
    expect(screen.getByTestId('scan-items-discount')).toHaveTextContent(/4\.00/);
    await fireEvent.press(screen.getByTestId('scan-item-1'));
    expect(screen.getByTestId('scan-items-charges')).toHaveTextContent(/9\.00/);
    expect(screen.getByTestId('scan-items-total')).toHaveTextContent(/66\.60/);
  });

  test('a bill with no charges shows only the total line', async () => {
    const receipt = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Total 100.00'], 'USD');
    await render(<ScanResult check={check(10000, false)} currency="USD" items={{ state: 'found', receipt }} onChoose={() => {}} />);
    expect(screen.queryByTestId('scan-items-charges')).toBeNull();
    expect(screen.getByText('All 2 items')).toBeTruthy();
  });

  test('a long bill shows the first items until "Show all"', async () => {
    const lines = ['MART', ...Array.from({ length: 12 }, (_, i) => `Item${String.fromCharCode(65 + i)} ${i + 1}.00`), 'Total 78.00'];
    const receipt = parseReceiptItems(lines, 'USD');
    expect(receipt.items).toHaveLength(12);
    await render(<ScanResult check={check(7800, false)} currency="USD" items={{ state: 'found', receipt }} onChoose={() => {}} />);
    expect(screen.queryByTestId('scan-item-8')).toBeNull();
    expect(screen.getByText('All 12 items')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scan-items-more'));
    expect(screen.getByTestId('scan-item-11')).toBeTruthy();
    expect(screen.queryByTestId('scan-items-more')).toBeNull();
  });

  test('"Who had what?" passes only the ticked items', async () => {
    const receipt = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 110.00'], 'USD');
    const onItemize = jest.fn();
    await render(<ScanResult check={check(11000, false)} currency="USD" items={{ state: 'found', receipt }} onChoose={() => {}} onItemize={onItemize} />);
    await fireEvent.press(screen.getByTestId('scan-item-1'));
    await fireEvent.press(screen.getByTestId('scan-itemize'));
    const [draft, amount] = onItemize.mock.calls[0];
    expect(draft.items.map((i: { name: string }) => i.name)).toEqual(['Pizza']);
    expect(amount).toBe('66.00');
  });
});

describe('the rest of the bill and editing', () => {
  const { fireEvent } = require('@testing-library/react-native');
  const { parseReceiptItems } = require('../../src/share/receiptItems');
  // Items read: 60 + 40, tax 10; the bill says 125, so 15 was not read as items.
  const receipt = parseReceiptItems(['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 125.00'], 'USD');
  const items = { state: 'found' as const, receipt };

  test('what the items leave unexplained is one ticked line, so everything ticked is the bill', async () => {
    const onChoose = jest.fn();
    await render(<ScanResult check={check(12500, false)} currency="USD" items={items} onChoose={onChoose} />);
    expect(screen.getByTestId('scan-item-rest')).toHaveTextContent(/15\.00/);
    expect(screen.getByText('All 3 items')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('scan-use-only'));
    expect(onChoose).toHaveBeenCalledWith('125.00', false, expect.stringMatching(/125\.00/));
  });

  test('unticking the rest leaves it and its share of tax out', async () => {
    await render(<ScanResult check={check(12500, false)} currency="USD" items={items} onChoose={() => {}} />);
    await fireEvent.press(screen.getByTestId('scan-item-rest'));
    // 100 of items plus 100/115 of the 10 tax.
    expect(screen.getByTestId('scan-items-total')).toHaveTextContent(/108\.70/);
  });

  test('adding the missed item makes the rest line go away', async () => {
    await render(<ScanResult check={check(12500, false)} currency="USD" items={items} onChoose={() => {}} />);
    await fireEvent.press(screen.getByTestId('scan-items-add'));
    await fireEvent.changeText(screen.getByTestId('scan-edit-name-2'), 'Dessert');
    await fireEvent.changeText(screen.getByTestId('scan-edit-price-2'), '15.00');
    await fireEvent.press(screen.getByTestId('scan-items-done'));
    expect(screen.queryByTestId('scan-item-rest')).toBeNull();
    expect(screen.getByText('Dessert')).toBeTruthy();
    expect(screen.getByTestId('scan-items-total')).toHaveTextContent(/125\.00/);
  });

  test('a price edited above the bill is flagged, and a bad price keeps the editor open', async () => {
    await render(<ScanResult check={check(12500, false)} currency="USD" items={items} onChoose={() => {}} />);
    await fireEvent.press(screen.getByTestId('scan-items-edit'));
    await fireEvent.changeText(screen.getByTestId('scan-edit-price-0'), '90.00');
    expect(screen.getByText(/add up to .*15\.00 more than the bill/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('scan-edit-price-1'), 'abc');
    await fireEvent.press(screen.getByTestId('scan-items-done'));
    expect(screen.getByText('Check the price')).toBeTruthy();
    expect(screen.getByTestId('scan-items-done')).toBeTruthy();
  });

  test('a removed line goes into the rest; "Who had what?" carries the rest as an item', async () => {
    const onItemize = jest.fn();
    await render(<ScanResult check={check(12500, false)} currency="USD" items={items} onChoose={() => {}} onItemize={onItemize} />);
    await fireEvent.press(screen.getByTestId('scan-items-edit'));
    await fireEvent.press(screen.getByTestId('scan-edit-remove-1'));
    await fireEvent.press(screen.getByTestId('scan-items-done'));
    expect(screen.getByTestId('scan-item-rest')).toHaveTextContent(/55\.00/);
    await fireEvent.press(screen.getByTestId('scan-itemize'));
    const [draft, amount] = onItemize.mock.calls[0];
    expect(draft.items.map((i: { name: string; amountText: string }) => [i.name, i.amountText])).toEqual([['Pizza', '60.00'], ['Rest of the bill', '55.00']]);
    expect(amount).toBe('125.00');
  });
});
