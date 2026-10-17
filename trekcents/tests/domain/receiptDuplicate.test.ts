import { findDuplicateReceipt } from '../../src/domain/receiptDuplicate';

const receipts = [{ receiptId: 'r1', sha256: 'aa', status: 'READY' }, { receiptId: 'r2', sha256: 'bb', status: 'FAILED' }];
const expenses = [
  { expenseId: 'e1', description: 'Lunch', receiptId: 'r1' },
  { expenseId: 'e2', description: 'Cab', receiptId: 'r2' },
  { expenseId: 'e3', description: 'Old', receiptId: 'r1', deletedAt: 5 },
];

test('finds the live expense that already uses the same photo', () => {
  expect(findDuplicateReceipt('aa', receipts, expenses)).toEqual({ expenseId: 'e1', description: 'Lunch' });
});
test('ignores the expense being edited, deleted expenses, failed uploads and other photos', () => {
  expect(findDuplicateReceipt('aa', receipts, expenses, 'e1')).toBeNull();
  expect(findDuplicateReceipt('aa', receipts, [expenses[2]])).toBeNull();
  expect(findDuplicateReceipt('bb', receipts, expenses)).toBeNull();
  expect(findDuplicateReceipt('cc', receipts, expenses)).toBeNull();
});
test('an expense whose photo was replaced no longer counts', () => {
  expect(findDuplicateReceipt('aa', receipts, [{ expenseId: 'e1', description: 'Lunch', receiptId: 'r9' }])).toBeNull();
});
