import { formatMoneyCode } from '../../i18n/money';
import { SETTLEMENT_CATEGORY } from '../../domain/categories';
import { allocate, AllocationFailure, isShareMode, paidAmounts, splitParticipantIds, type Expense } from '../../domain/allocate';
import { minorToDecimalString } from '../../domain/money';
import { participantLabels } from '../../domain/participantLabels';
import { summarize, suggestTransfers } from '../../domain/settle';
import type { GroupDoc, ParticipantDoc } from '../../domain/schema';

// Bump when columns or metadata rows change meaning, so a reader can tell files apart.
export const CSV_SCHEMA_VERSION = '2';
export const CSV_HEADERS = ['Group', 'Group currency', 'Expense ID', 'Date', 'Description', 'Category', 'Payer', 'Split mode', 'Split participants', 'Original currency', 'Original amount', 'Exchange rate to group currency', 'Converted amount', 'Receipt present', 'Sync status', 'Last updated', 'Deleted', 'Payer participant IDs', 'Split participant IDs', 'Expense revision'];
export const CSV_PARTICIPANT_HEADERS = ['Participant ID', 'Name', 'Name in this file', 'Account'];
// Structural inputs, so mobile (SQLite views) and web (in-memory feed) can both
// feed the export without this module importing either data layer.
export type ExportDetail = { groupId: string; group: GroupDoc; participants: ParticipantDoc[] };
export type ExportExpenseView = {
  expense: Parameters<typeof splitParticipantIds>[0] & { groupId: string; expenseId: string; expenseDate: string; description: string; categoryId: string; payerParticipantId: string; splitMode: string; originalCurrencyCode: string; originalAmountMinor: number; rateToGroupCurrency: string; convertedGroupAmountMinor: number; receiptId?: string | null; revision?: number };
  deleted: boolean;
  status: string;
  receipt: unknown | null;
};
export type ExportOperation = { group_id: string; entity_type: string; entity_id: string; updated_at?: unknown };
// `complete` is true only when the caller has proof the dataset is whole (web:
// change feed hydrated to hasMore=false). `sample` is the mobile local fixture.
export type ExportSnapshot = { detail: ExportDetail; expenses: ExportExpenseView[]; categories: Map<string, string>; operations: ExportOperation[]; asOf: number; sample: boolean; complete?: boolean;
  // What balances count, when it differs from `expenses` (mobile: payment changes waiting for the receiver's confirmation).
  balances?: readonly Expense[] };
const balancesOf = (s: ExportSnapshot): readonly Expense[] => s.balances ?? s.expenses.filter(v => !v.deleted).map(v => v.expense);
// Quote every cell for RFC 4180; prevent spreadsheet formulas even after a
// leading control/whitespace prefix. Never modify the stored value.
export function csvCell(value: string): string {
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) || /^[\u0000-\u001f]/u.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
function iso(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value); if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  if (value && typeof value === 'object' && 'seconds' in value) return iso(Number(value.seconds) * 1000);
  if (value && typeof value === 'object' && '_seconds' in value) return iso(Number(value._seconds) * 1000);
  return 'UNKNOWN';
}
export function exportCsv(s: ExportSnapshot): string {
  const { group: g, participants } = s.detail;
  // Names are for reading; the ID columns are what identify people. Two people with the same name get different labels.
  const labels = participantLabels(participants);
  const name = (id: string) => labels.get(id) ?? 'Unknown participant';
  // A Firestore listener delivering cached rows is not a completeness proof.
  // Only our immutable local fixture has a known complete record set.
  const rows: string[][] = [
    ['Export coverage', s.sample ? 'COMPLETE LOCAL SAMPLE' : s.complete ? 'COMPLETE' : 'PARTIAL — cached records only; may omit expenses'],
    ['As of', new Date(s.asOf).toISOString()], ['Pending changes included', 'YES'],
    ['Export schema', CSV_SCHEMA_VERSION], ['Group ID', s.detail.groupId], CSV_HEADERS,
  ];
  for (const v of s.expenses) {
    const e = v.expense;
    const op = s.operations.filter(o => o.group_id === e.groupId && o.entity_type === 'expense' && o.entity_id === e.expenseId).at(-1);
    let split: string[]; let splitIds: string[] = [];
    try {
      // Unequal splits list each person's share in the group currency, so the file shows who owes what.
      if (isShareMode(e.splitMode)) {
        const shares = [...allocate(e, participants, g.accountingStartDate)];
        splitIds = shares.map(([id]) => id);
        split = shares.map(([id, m]) => `${name(id)}: ${minorToDecimalString(m, g.groupCurrencyCode)}`);
      } else { splitIds = splitParticipantIds(e, participants, g.accountingStartDate); split = splitIds.map(name); }
    }
    catch (err) { split = [err instanceof AllocationFailure && err.detail.code === 'UNSUPPORTED_SHAPE' ? 'UNKNOWN — saved by a newer MoniSplit' : 'UNKNOWN — participant data incomplete']; }
    let payer = name(e.payerParticipantId); let payerIds = [e.payerParticipantId];
    // Several payers list what each paid in the group currency, like unequal splits.
    try {
      if (e.payerContributions) {
        const paid = [...paidAmounts(e, participants)];
        payerIds = paid.map(([id]) => id);
        payer = paid.map(([id, m]) => `${name(id)}: ${minorToDecimalString(m, g.groupCurrencyCode)}`).join('; ');
      }
    }
    catch { /* the split column already says why */ }
    rows.push([g.name, g.groupCurrencyCode, e.expenseId, e.expenseDate, e.description, e.categoryId === SETTLEMENT_CATEGORY ? 'Payment' : s.categories.get(e.categoryId) ?? e.categoryId,
      payer, e.splitMode, JSON.stringify(split), e.originalCurrencyCode,
      minorToDecimalString(e.originalAmountMinor, e.originalCurrencyCode), e.rateToGroupCurrency,
      minorToDecimalString(e.convertedGroupAmountMinor, g.groupCurrencyCode), e.receiptId || v.receipt ? 'YES' : 'NO',
      v.status, iso(op?.updated_at ?? (e as unknown as { updatedAt?: unknown }).updatedAt), v.deleted ? 'YES' : 'NO',
      JSON.stringify(payerIds), JSON.stringify(splitIds), e.revision == null ? '' : String(e.revision)]);
  }
  // Everyone in the group, after the expenses so the expense header stays on a fixed row. Whether an account is
  // linked is shown, never which account.
  rows.push([], CSV_PARTICIPANT_HEADERS,
    ...participants.map(p => [p.participantId, p.displayName, name(p.participantId), p.claimedByUid ? 'Linked' : 'Not linked']));
  return '\uFEFF' + rows.map(row => Array.from({ length: CSV_HEADERS.length }, (_, i) => csvCell(row[i] ?? '')).join(',')).join('\r\n') + '\r\n';
}
export type SummaryLabels = { coverage: string; asOf: string; period: string; total: string; paid: string; share: string; balance: string; transfers: string; disclaimer: string };
export function exportSummary(s: ExportSnapshot, labels: SummaryLabels): string {
  const { group: g, participants } = s.detail;
  const summary = summarize(balancesOf(s), participants, g.accountingStartDate);
  const money = (n: number) => formatMoneyCode(n, g.groupCurrencyCode);
  const shown = participantLabels(participants);
  const name = (id: string) => shown.get(id)!;
  const dates = s.expenses.filter(v => !v.deleted).map(v => v.expense.expenseDate).sort();
  return [g.name, labels.coverage, `${labels.asOf}: ${new Date(s.asOf).toISOString()}`,
    `${labels.period}: ${g.accountingStartDate} – ${dates.at(-1) ?? g.accountingStartDate}`, `${labels.total}: ${money(summary.totalMinor)}`,
    ...participants.map(p => { const v = summary.people.get(p.participantId)!; return `${name(p.participantId)}: ${labels.paid} ${money(v.paidMinor)} · ${labels.share} ${money(v.shareMinor)} · ${labels.balance} ${money(v.balanceMinor)}`; }),
    labels.transfers, ...suggestTransfers(summary.people).map(t => `${name(t.fromParticipantId)} → ${name(t.toParticipantId)}: ${money(t.amountMinor)}`), labels.disclaimer].join('\n');
}

export type SettlementTextLabels = { heading: string; total: string; paidSuffix: string; toSettle: string; allSettled: string; viewLink: string };
// The short, chat-friendly message: who is owed what and who pays whom. No timestamps or coverage notes (the full
// summary has those); `link` is a view-only guest URL when the sender made one.
export function settlementShareText(s: ExportSnapshot, labels: SettlementTextLabels, link?: string | null): string {
  const { group: g, participants } = s.detail;
  const summary = summarize(balancesOf(s), participants, g.accountingStartDate);
  const money = (n: number) => formatMoneyCode(n, g.groupCurrencyCode);
  const shown = participantLabels(participants);
  const name = (id: string) => shown.get(id)!;
  const transfers = suggestTransfers(summary.people);
  return [`${labels.heading.replace('{0}', g.name)}`, `${labels.total}: ${money(summary.totalMinor)}`,
    ...participants.filter(p => summary.people.get(p.participantId)!.paidMinor > 0)
      .map(p => `• ${name(p.participantId)} ${labels.paidSuffix.replace('{0}', money(summary.people.get(p.participantId)!.paidMinor))}`),
    '', transfers.length ? labels.toSettle : labels.allSettled,
    ...transfers.map(t => `${name(t.fromParticipantId)} → ${name(t.toParticipantId)}: ${money(t.amountMinor)}`),
    ...(link ? ['', `${labels.viewLink}: ${link}`] : [])].join('\n');
}
