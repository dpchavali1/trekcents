import { locale, tr } from '../../i18n/core';
import { formatMoney } from '../../i18n/money';
import type { HomeGroupCard } from '../../data/groups';

/** One line for net position and one for what to do about it; null until the account is linked to a person. */
export function positionLines(card: HomeGroupCard): { headline: string; status: string; tone: 'good' | 'bad' | 'neutral' } | null {
  const { myBalanceMinor: bal, settlement } = card;
  if (card.revoked || bal == null || !settlement) return null;
  const n = new Intl.NumberFormat(locale());
  if (bal > 0) return { headline: tr("You get back {0}", [formatMoney(bal, card.currencyCode)]), tone: 'good',
    status: settlement.toReceive === 1 ? tr("{0} person owes you", [n.format(1)]) : tr("{0} people owe you", [n.format(settlement.toReceive)]) };
  if (bal < 0) return { headline: tr("You owe {0}", [formatMoney(-bal, card.currencyCode)]), tone: 'bad',
    status: settlement.toPay === 1 ? tr("{0} payment to settle", [n.format(1)]) : tr("{0} payments to settle", [n.format(settlement.toPay)]) };
  return { headline: tr("All settled"), status: '', tone: 'neutral' };
}
