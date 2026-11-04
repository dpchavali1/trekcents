// Warn-only bill total check: shown when the typed amount differs from the bill, flags swapped digits,
// Use fills the amount, Keep mine dismisses, and a bill with no readable total shows nothing.
import { render, screen, userEvent } from '@testing-library/react-native';
import React, { useState } from 'react';
import { BillTotalNote } from '../../src/features/expenses/BillTotalNote';
import { useBillTotal } from '../../src/features/expenses/useBillTotal';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
let mockText = 'Burger 12.00\nTotal 84.20';
const mockReadUris: string[] = [];
const mockCleanup = jest.fn();
// The attach-time check reads its own OCR copy of the attachment (runOcrJob), never the stored file.
jest.mock('../../src/data/ocrImage', () => ({
  prepareOcrImage: async (picked: string) => ({ uri: `${picked}#copy`, tiles: async () => [], cleanup: mockCleanup }),
}));
jest.mock('../../src/share/ocrNative', () => ({
  nativeTextRecognizer: {
    recognizeLines: async (u: string) => {
      mockReadUris.push(u);
      return mockText ? mockText.split('\n') : [];
    },
  },
}));

function Harness({ uri = 'file:///bill.jpg', start = '48.20' }: { uri?: string; start?: string }) {
  const [amount, setAmount] = useState(start);
  const bill = useBillTotal(uri, 'USD');
  return (
    <>
      {bill ? <BillTotalNote check={bill} amountText={amount} currency="USD" canUse onUse={setAmount} /> : null}
      <>{/* the current amount, for assertions */}</>
      {React.createElement('Text' as never, { testID: 'amount' }, amount)}
    </>
  );
}

beforeEach(() => {
  mockText = 'Burger 12.00\nTotal 84.20';
  mockReadUris.length = 0;
  mockCleanup.mockClear();
});

test('reads the OCR copy, not the stored attachment, and deletes the copy', async () => {
  await render(<Harness />);
  expect(await screen.findByText(/The bill looks like USD 84\.20/)).toBeTruthy();
  expect(mockReadUris).toEqual(['file:///bill.jpg#copy']);
  expect(mockCleanup).toHaveBeenCalledTimes(1);
});

test('warns, notes swapped digits, and Use fills the bill total', async () => {
  await render(<Harness />);
  expect(await screen.findByText(/The bill looks like .*84\.20.*you entered .*48\.20.*digits look swapped/)).toBeTruthy();
  await userEvent.setup().press(screen.getByTestId('bill-total-use'));
  expect(screen.getByTestId('amount').props.children).toBe('84.20');
  expect(screen.queryByText(/The bill looks like/)).toBeNull();
  expect(screen.getByTestId('bill-total-match')).toBeTruthy();
});

test('Keep mine dismisses the note for that photo', async () => {
  await render(<Harness />);
  await userEvent.setup().press(await screen.findByTestId('bill-total-keep'));
  expect(screen.queryByText(/The bill looks like/)).toBeNull();
});

test('a match shows one quiet line, and a bill with no readable total shows nothing', async () => {
  await render(<Harness start="84.20" />);
  expect(await screen.findByTestId('bill-total-match')).toBeTruthy();
  expect(screen.queryByText(/The bill looks like/)).toBeNull();
  expect(screen.queryByTestId('bill-total-keep')).toBeNull();
  mockText = 'Thank you!';
  await render(<Harness uri="file:///other.jpg" />);
  expect(screen.queryByText(/The bill looks like/)).toBeNull();
});
