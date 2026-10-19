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

export function tripWrapUpText(i: TripWrapUpInput, l: TripWrapUpLabels): string {
  const x = i.insights;
  const big = x.largest[0];
  return [l.heading.replace('{0}', i.groupName),
    `${l.total}: ${i.money(i.totalMinor)}`,
    ...(i.peopleCount > 1 ? [`${l.perPerson}: ${i.money(x.perPersonMinor)}`] : []),
    ...(x.dayCount > 0 ? [`${l.days}: ${x.dayCount}`] : []),
    ...(big ? [`${l.biggest}: ${big.label || '—'} (${i.money(big.minor)})`] : []),
    ...(x.priciestDay ? [`${l.priciestDay}: ${i.day(x.priciestDay.date)} (${i.money(x.priciestDay.minor)})`] : []),
    ...(i.topCategory ? [`${l.topCategory}: ${i.topCategory.label} (${i.money(i.topCategory.minor)})`] : []),
    ...(i.topPayer && i.peopleCount > 1 && i.topPayer.paidMinor > 0 ? [`${l.paidMost}: ${i.topPayer.name} (${i.money(i.topPayer.paidMinor)})`] : []),
  ].join('\n');
}
