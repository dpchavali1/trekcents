import { tr } from '../../i18n/core';
// Group overview as display rows (spec 2.4, 5.2, 5.4). All money comes from
// domain/settle; this only attaches names, orders rows and computes bar
// widths for the charts.
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import { compareDates, type LocalDate } from '../../domain/dates';
import { buildInsights, type InsightExpense, type Insights } from '../../domain/insights';
import type { ParticipantDoc } from '../../domain/schema';
import { suggestTransfers, type GroupSummary } from '../../domain/settle';

export interface PersonRow {
  participantId: string;
  name: string;
  paidMinor: number;
  shareMinor: number;
  balanceMinor: number;
}

export interface TransferRow {
  fromId: string;
  toId: string;
  from: string;
  to: string;
  amountMinor: number;
}

export interface BarRow {
  key: string;
  label: string;
  minor: number;
  fraction: number; // of the largest bar, 0–1
}

export interface Dashboard {
  totalMinor: number;
  peopleCount: number;
  transfers: TransferRow[];
  people: PersonRow[];
  byCategory: BarRow[];
  byDay: BarRow[];
  lateJoiners: { participantId: string; name: string; from: LocalDate }[];
  insights: Insights;
}

// Text for a settle-up reminder sent through the share sheet (decision 8).
// The user picks the app and the person; MoniSplit never sends anything itself.
// payLines are ready-made "Pay via Venmo: <link>" lines, present only when the sender is the one owed and has saved handles.
export const reminderMessage = (transfer: TransferRow, amount: string, groupName: string, payLines: readonly string[] = []) =>
  [tr("Hi {0}, MoniSplit shows you owe {1} {2} for “{3}”. Once it's paid, it can be marked as paid in the app.", [transfer.from, transfer.to, amount, groupName]), ...payLines].join('\n');

const categoryLabel = (id: string, custom: ReadonlyMap<string, string>) =>
  (BUILT_IN_CATEGORIES.find((c) => c.id === id) ? tr(BUILT_IN_CATEGORIES.find((c) => c.id === id)!.label) : custom.get(id) ?? id);

function bars(entries: [string, string, number][]): BarRow[] {
  const max = Math.max(1, ...entries.map((e) => e[2]));
  return entries.map(([key, label, minor]) => ({ key, label, minor, fraction: minor / max }));
}

export function buildDashboard(
  summary: GroupSummary,
  participants: readonly ParticipantDoc[],
  accountingStartDate: LocalDate,
  customCategories: ReadonlyMap<string, string> = new Map(),
  expenses: readonly InsightExpense[] = [],
): Dashboard {
  const name = (id: string) => {
    const p = participants.find((x) => x.participantId === id);
    return p ? (p.leftDate ? tr("{0} (left)", [p.displayName]) : p.displayName) : '?';
  };
  const people = [...summary.people.entries()]
    .map(([participantId, t]) => ({ participantId, name: name(participantId), ...t }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.participantId.localeCompare(b.participantId));
  const peopleCount = participants.filter((p) => p.isActive && !p.leftDate).length;
  return {
    totalMinor: summary.totalMinor,
    peopleCount,
    transfers: suggestTransfers(summary.people).map((t) => ({
      fromId: t.fromParticipantId,
      toId: t.toParticipantId,
      from: name(t.fromParticipantId),
      to: name(t.toParticipantId),
      amountMinor: t.amountMinor,
    })),
    people,
    byCategory: bars(
      [...summary.byCategoryMinor.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id, minor]) => [id, categoryLabel(id, customCategories), minor]),
    ),
    byDay: bars([...summary.byDateMinor.entries()].sort((a, b) => compareDates(a[0], b[0])).map(([d, minor]) => [d, d, minor])),
    lateJoiners: participants
      .filter((p) => p.joiningPolicy === 'PROSPECTIVE' && compareDates(p.effectiveFromDate, accountingStartDate) > 0)
      .map((p) => ({ participantId: p.participantId, name: p.displayName, from: p.effectiveFromDate }))
      .sort((a, b) => compareDates(a.from, b.from) || a.name.localeCompare(b.name)),
    insights: buildInsights(expenses, peopleCount),
  };
}
