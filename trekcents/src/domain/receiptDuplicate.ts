// "This photo is already on another expense": same stored bytes (sha256) on a live expense in the group.
// Pure, so web (snapshot) and mobile (SQLite rows) share it. A different photo of the same bill does not match.
export interface HashedReceipt { receiptId: string; sha256: string; status?: string }
export interface ExpenseRef { expenseId: string; description: string; receiptId?: string | null; deletedAt?: unknown }

export function findDuplicateReceipt(
  sha256: string,
  receipts: readonly HashedReceipt[],
  expenses: readonly ExpenseRef[],
  exceptExpenseId?: string,
): { expenseId: string; description: string } | null {
  const ids = new Set(receipts.filter((r) => r.sha256 === sha256 && r.status !== 'FAILED').map((r) => r.receiptId));
  if (ids.size === 0) return null;
  const hit = expenses.find((e) => !e.deletedAt && e.expenseId !== exceptExpenseId && !!e.receiptId && ids.has(e.receiptId));
  return hit ? { expenseId: hit.expenseId, description: hit.description } : null;
}
