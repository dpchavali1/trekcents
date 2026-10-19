// The content of the trip summary PDF, shared by mobile and web: the wrap-up facts, who paid and owes what, what is
// left to settle and where the money went. Pure; the caller supplies translated labels and a money formatter.
import type { PrintableDoc } from './printableHtml';
import { tripFacts, type TripWrapUpInput, type TripWrapUpLabels } from './tripWrapUp';

export interface TripSummaryInput extends TripWrapUpInput {
  people: { name: string; paidMinor: number; shareMinor: number; balanceMinor: number }[];
  transfers: { from: string; to: string; amountMinor: number }[];
  categories: { label: string; minor: number }[];
  generatedOn: string;
}
export interface TripSummaryLabels extends TripWrapUpLabels {
  subtitle: string; // "Created {0} with MoniSplit"
  people: string; name: string; paid: string; share: string; balance: string;
  toSettle: string; allSettled: string; byCategory: string; disclaimer: string;
}

export function tripSummaryDoc(i: TripSummaryInput, l: TripSummaryLabels): PrintableDoc {
  return {
    title: l.heading.replace('{0}', i.groupName),
    subtitle: l.subtitle.replace('{0}', i.generatedOn),
    facts: tripFacts(i, l),
    sections: [
      { heading: l.people, head: [l.name, l.paid, l.share, l.balance], rows: i.people.map((p) => [p.name, i.money(p.paidMinor), i.money(p.shareMinor), i.money(p.balanceMinor)]) },
      { heading: l.toSettle, rows: i.transfers.length ? i.transfers.map((t) => [`${t.from} → ${t.to}`, i.money(t.amountMinor)]) : [[l.allSettled]] },
      { heading: l.byCategory, rows: i.categories.map((c) => [c.label, i.money(c.minor)]) },
    ],
    footer: l.disclaimer,
  };
}
