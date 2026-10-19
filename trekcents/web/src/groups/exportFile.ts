import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { exportCsv, exportSummary, settlementShareText, type ExportSnapshot } from '../../../src/features/sharing/exportModel';
import type { GroupSnapshot } from './store';

/** Full export is only offered for a group the change feed has fully loaded (hasMore=false), never a partial one. */
export const canExport = (s: GroupSnapshot) => s.status === 'COMPLETE' && !!s.group;

export function exportSnapshot(groupId: string, s: GroupSnapshot, now: number): ExportSnapshot {
  const categories = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, c.label]));
  for (const c of s.categories) categories.set(c.categoryId, c.label);
  return {
    detail: { groupId, group: s.group!, participants: s.participants },
    expenses: s.expenses.map((e) => ({ expense: e as never, deleted: !!e.deletedAt, status: 'SYNCED', receipt: s.receipts.find((r) => r.receiptId === e.receiptId) ?? null })),
    categories, operations: [], asOf: now, sample: false, complete: true,
  };
}

export const buildCsv = (groupId: string, s: GroupSnapshot, now: number) => exportCsv(exportSnapshot(groupId, s, now));
export const buildSummary = (groupId: string, s: GroupSnapshot, now: number, labels: Parameters<typeof exportSummary>[1]) => exportSummary(exportSnapshot(groupId, s, now), labels);
export const buildSettlementText = (groupId: string, s: GroupSnapshot, now: number, labels: Parameters<typeof settlementShareText>[1], link?: string | null) => settlementShareText(exportSnapshot(groupId, s, now), labels, link);

export const csvFileName = (groupName: string, now: number) =>
  `${groupName.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'group'}-${new Date(now).toISOString().slice(0, 10)}.csv`;

export function downloadCsv(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
