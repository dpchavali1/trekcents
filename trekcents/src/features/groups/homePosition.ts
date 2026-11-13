import { locale, tr } from '../../i18n/core';
import { formatMoney } from '../../i18n/money';
import type { HomeGroupCard } from '../../data/groups';
import { isSample } from '../../data/sample';
import { isCloudSample } from '../../data/sampleGroup';

export type Position = {
  /** The whole sentence ("You get back ₹500.00"), for screen readers. */
  headline: string;
  /** The words alone ("You get back"), shown above the amount so the amount never wraps. */
  label: string;
  /** The amount alone; empty when settled. */
  amount: string;
  status: string;
  tone: 'good' | 'bad' | 'neutral';
};

/** One line for net position and one for what to do about it; null until the account is linked to a person. */
export function positionLines(card: HomeGroupCard): Position | null {
  const { myBalanceMinor: bal, settlement } = card;
  if (card.revoked || bal == null || !settlement) return null;
  const n = new Intl.NumberFormat(locale());
  if (bal > 0) {
    const amount = formatMoney(bal, card.currencyCode);
    return { headline: tr("You get back {0}", [amount]), label: tr("You get back"), amount, tone: 'good',
      status: settlement.toReceive === 1 ? tr("{0} person owes you", [n.format(1)]) : tr("{0} people owe you", [n.format(settlement.toReceive)]) };
  }
  if (bal < 0) {
    const amount = formatMoney(-bal, card.currencyCode);
    return { headline: tr("You owe {0}", [amount]), label: tr("You owe"), amount, tone: 'bad',
      status: settlement.toPay === 1 ? tr("{0} payment to settle", [n.format(1)]) : tr("{0} payments to settle", [n.format(settlement.toPay)]) };
  }
  return { headline: tr("All settled"), label: tr("All settled"), amount: '', status: '', tone: 'neutral' };
}

export type CurrencySummary = {
  currencyCode: string;
  /** What others owe you, summed over groups where you are owed (minor units, ≥ 0). */
  owedMinor: number;
  owedGroups: number;
  /** What you owe, summed over groups where you owe (minor units, ≥ 0). */
  oweMinor: number;
  oweGroups: number;
};

/**
 * Your position across groups for the Home summary, one entry per currency: amounts in different currencies are never
 * added together (no exchange rates). Owed and owe stay separate rather than netted, because they are different people.
 * Leaves out sample groups (made-up money), archived and removed groups, and groups not yet linked to you. Ordered by
 * the larger side, biggest first; currencies where everything is settled are dropped.
 */
export function summarizePositions(cards: readonly HomeGroupCard[]): CurrencySummary[] {
  const by = new Map<string, CurrencySummary>();
  for (const c of cards) {
    if (c.revoked || c.archived || c.myBalanceMinor == null || !c.settlement) continue;
    if (isSample(c.groupId) || isCloudSample(c.groupId)) continue;
    const s = by.get(c.currencyCode) ?? { currencyCode: c.currencyCode, owedMinor: 0, owedGroups: 0, oweMinor: 0, oweGroups: 0 };
    if (c.myBalanceMinor > 0) { s.owedMinor += c.myBalanceMinor; s.owedGroups += 1; }
    if (c.myBalanceMinor < 0) { s.oweMinor -= c.myBalanceMinor; s.oweGroups += 1; }
    by.set(c.currencyCode, s);
  }
  return [...by.values()]
    .filter((s) => s.owedMinor > 0 || s.oweMinor > 0)
    .sort((a, b) => Math.max(b.owedMinor, b.oweMinor) - Math.max(a.owedMinor, a.oweMinor));
}
