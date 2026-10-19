// The "trip wrap-up" message: a few friendly numbers about a finished group, ready to paste into a chat. Pure; the
// caller supplies translated labels and a money formatter, like settlementShareText.
import type { Insights } from './insights';

export interface TripWrapUpInput {
  groupName: string;
  totalMinor: number;
  peopleCount: number;
  insights: Insights;
  topCategory: { label: string; minor: number } | null;
  topPayer: { name: string; paidMinor: number } | null;
  /** Days are shown as the date text the caller already formats. */
  day: (date: string) => string;
  money: (minor: number) => string;
}
export interface TripWrapUpLabels { heading: string; total: string; perPerson: string; days: string; biggest: string; priciestDay: string; topCategory: string; paidMost: string }

/** The wrap-up as label/value pairs, in display order; lines with no data are left out. */
export function tripFacts(i: TripWrapUpInput, l: TripWrapUpLabels): [string, string][] {
  const x = i.insights;
  const big = x.largest[0];
  const facts: [string, string | null][] = [
    [l.total, i.money(i.totalMinor)],
    [l.perPerson, i.peopleCount > 1 ? i.money(x.perPersonMinor) : null],
    [l.days, x.dayCount > 0 ? String(x.dayCount) : null],
    [l.biggest, big ? `${big.label || '—'} (${i.money(big.minor)})` : null],
    [l.priciestDay, x.priciestDay ? `${i.day(x.priciestDay.date)} (${i.money(x.priciestDay.minor)})` : null],
    [l.topCategory, i.topCategory ? `${i.topCategory.label} (${i.money(i.topCategory.minor)})` : null],
    [l.paidMost, i.topPayer && i.peopleCount > 1 && i.topPayer.paidMinor > 0 ? `${i.topPayer.name} (${i.money(i.topPayer.paidMinor)})` : null],
  ];
  return facts.filter((f): f is [string, string] => f[1] !== null);
}

export function tripWrapUpText(i: TripWrapUpInput, l: TripWrapUpLabels): string {
  return [l.heading.replace('{0}', i.groupName), ...tripFacts(i, l).map(([k, v]) => `${k}: ${v}`)].join('\n');
}
