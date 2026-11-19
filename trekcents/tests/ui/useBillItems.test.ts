// useBillItems: items recovered by the layout-row read are cached per photo, lines, currency and bill total, so a
// currency or total change never offers the old list (cents read as fils) while the new read runs.
import { act, renderHook } from '@testing-library/react-native';
import { useBillItems } from '../../src/features/expenses/useBillItems';

jest.mock('../../src/share/ocrNative', () => ({ nativeTextRecognizer: {} }));
const pending: ((r: { ok: true; text: string }) => void)[] = [];
jest.mock('../../src/data/ocrJob', () => ({
  runOcrJob: jest.fn(() => new Promise((resolve) => pending.push(resolve))),
}));

// The scan's own lines miss the items, so the layout-row read is used.
const lines = ['CAFE', 'Total 110.00'];
const rows = ['CAFE', 'Pizza 60.00', 'Beer 40.00', 'Tax 10.00', 'Total 110.00'].join('\n');

test('a currency or bill total change shows reading, not the cached items', async () => {
  const { result, rerender } = await renderHook(
    (p: { currency: string; billMinor: number }) => useBillItems('file:///bill.jpg', lines, p.billMinor, p.currency),
    { initialProps: { currency: 'USD', billMinor: 11000 } },
  );
  expect(result.current.state).toBe('reading');
  await act(async () => pending.shift()!({ ok: true, text: rows }));
  expect(result.current.state).toBe('found');

  await rerender({ currency: 'KWD', billMinor: 110000 });
  expect(result.current.state).toBe('reading');

  // The new read finishes in the new currency: its items are offered.
  await act(async () => pending.at(-1)!({ ok: true, text: rows.replace(/\.00/g, '.000') }));
  expect(result.current.state).toBe('found');
  expect(result.current.state === 'found' && result.current.receipt.items[0].amountMinor).toBe(60000);
});
