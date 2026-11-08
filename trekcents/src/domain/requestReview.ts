// What a voter sees on an approval: the proposed values next to the saved ones and each person's effect.
// Shared by the web and mobile inboxes; `tx` is the caller's translator and `fmt` its money formatter.
export interface ExpenseSnap {
  description: string; amountMinor: number; originalAmountMinor: number; originalCurrencyCode: string; rate: string;
  payerParticipantId: string; expenseDate: string; splitMode: string; splitIds: string[]; receiptId: string | null;
  payers?: { participantId: string; amountMinor: number }[]; // several payers, in the group currency
}
export interface Effect { participantId: string; shareDeltaMinor: number; balanceDeltaMinor: number }
export interface ReviewPayload { before?: ExpenseSnap | null; after?: ExpenseSnap | null; names?: Record<string, string>; effects?: Effect[]; payment?: PaymentSnap }

export interface PaymentSnap {
  senderName: string | null; receiverName: string | null; expenseDate: string; amountMinor: number; currencyCode: string;
  senderParticipantId?: string; receiverParticipantId?: string | null;
}

type Tx = (key: string, params?: readonly unknown[]) => string;
type Fmt = (minor: number, code: string) => string;

export function reviewLines(review: ReviewPayload | undefined, deleting: boolean, groupCode: string, tx: Tx, fmt: Fmt): string[] {
  if (!review) return [];
  const name = (id: string) => review.names?.[id] ?? '?';
  const paidBy = (s: ExpenseSnap) => s.payers?.length
    ? s.payers.map((p) => name(p.participantId) + ' ' + fmt(p.amountMinor, groupCode)).join(', ')
    : name(s.payerParticipantId);
  const lines: string[] = [];
  const { before: a, after: b } = review;
  const pay = review.payment;
  if (pay) lines.push(tx('{0} paid {1} {2} on {3}', [pay.senderName ?? '?', pay.receiverName ?? '?', fmt(pay.amountMinor, pay.currencyCode), pay.expenseDate]));
  const changed = (label: string, x: string, y: string) => { if (x !== y) lines.push(tx(label, [x, y])); };
  if (a && b) {
    changed('Description: {0} → {1}', a.description, b.description);
    changed('Amount: {0} → {1}', fmt(a.originalAmountMinor, a.originalCurrencyCode), fmt(b.originalAmountMinor, b.originalCurrencyCode));
    changed('Rate: {0} → {1}', a.rate, b.rate);
    changed('Counted in the group as: {0} → {1}', fmt(a.amountMinor, groupCode), fmt(b.amountMinor, groupCode));
    changed('Paid by: {0} → {1}', paidBy(a), paidBy(b));
    changed('Date: {0} → {1}', a.expenseDate, b.expenseDate);
    changed('Split: {0} → {1}', a.splitIds.map(name).join(', '), b.splitIds.map(name).join(', '));
    const rec = (r: string | null) => tx(r ? 'a photo' : 'none');
    if (a.receiptId !== b.receiptId) lines.push(tx('Receipt: {0} → {1}', [rec(a.receiptId), b.receiptId ? tx(a.receiptId ? 'a different photo' : 'new photo') : tx('none')]));
  } else if (a && deleting) {
    lines.push(tx('Deleting: {0}, {1}, paid by {2}, {3}, split {4}', [a.description, fmt(a.originalAmountMinor, a.originalCurrencyCode), paidBy(a), a.expenseDate, a.splitIds.map(name).join(', ')]));
  } else if (b) {
    lines.push(tx('Description: {0}', [b.description]));
    lines.push(tx('Amount: {0}', [fmt(b.originalAmountMinor, b.originalCurrencyCode)]));
    lines.push(tx('Paid by: {0}', [paidBy(b)]));
    lines.push(tx('Date: {0}', [b.expenseDate]));
    lines.push(tx('Split: {0}', [b.splitIds.map(name).join(', ')]));
    if (b.originalCurrencyCode !== groupCode) lines.push(tx('Counted in the group as: {0}', [fmt(b.amountMinor, groupCode)]));
  }
  const effects = review.effects ?? [];
  if (effects.length) {
    const signed = (m: number) => (m < 0 ? '−' : '+') + fmt(Math.abs(m), groupCode);
    lines.push(tx('Effect on each person:'));
    for (const e of effects) lines.push(tx('{0}: share {1}, balance {2}', [name(e.participantId), signed(e.shareDeltaMinor), signed(e.balanceDeltaMinor)]));
  }
  return lines;
}
