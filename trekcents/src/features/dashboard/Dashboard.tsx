import { locale, tr } from '../../i18n/index';
// Overview (spec 2.4): total and "who pays whom" first, everything else
// behind collapsible sections. Plain-language labels (spec 2.1).
import React, { type ReactNode } from 'react';
import { Share, Text, View, type ViewStyle } from 'react-native';
import { Collapsible } from '../../components/Collapsible';
import { Body, Button, Card, Heading, Notice } from '../../components/ui';
import { formatMoney } from '../../i18n/money';
import { type as fontSize, tabularNums, useTheme, space } from '../../theme';
import { dayLabel, plural } from '../format';
import { FadeOnChange } from '../../components/FadeIn';
import { printableHtml } from '../../domain/printableHtml';
import { tripSummaryDoc } from '../../domain/tripSummaryDoc';
import { tripWrapUpText } from '../../domain/tripWrapUp';
import { shareTripPdf } from './tripPdf';
import { myTransfers, paymentRole, waitingPaymentFor, type BarRow, type Dashboard as Model, type TransferRow } from './dashboardModel';
import type { PaymentConfirmation } from '../groups/membershipModel';

export function Dashboard({
  model,
  groupName,
  currencyCode,
  today,
  pendingCount,
  part,
  attention,
  actions,
  onShareEarlier,
  onMarkPaid,
  onRemind,
  onRequest,
  myParticipantId,
  isLinked,
  confirmations = [],
  onRespond,
  respondBusy = null,
}: {
  model: Model;
  groupName: string;
  currencyCode: string;
  today: string;
  pendingCount: number;
  // The expense rows sit between the two parts, as a virtualized list owned by the screen: 'top' ends with the
  // "All expenses" heading, 'bottom' is everything after the rows.
  part: 'top' | 'bottom';
  // "Needs your attention" and hints: after the balance and "Your next payment", before the shortcuts.
  attention?: ReactNode;
  // Group shortcuts (invite, people, requests, activity), shown right under the balance.
  actions?: ReactNode;
  // Editors only (spec 3.5): offered on the "People who joined later" card.
  onShareEarlier?: (participantId: string) => void;
  // Editors only: records that a suggested payment was made ("I paid", "Confirm received" or "Ask … to confirm").
  onMarkPaid?: (transfer: TransferRow) => void;
  // Whether a person has an account the server can ask to confirm a payment to them.
  isLinked?: (participantId: string) => boolean;
  // Payments someone says they made to this account, and the answer to one (approve = received).
  confirmations?: readonly PaymentConfirmation[];
  onRespond?: (confirmation: PaymentConfirmation, approve: boolean) => void;
  respondBusy?: string | null;
  // Opens the share sheet with a reminder; not offered on the user's own debts.
  onRemind?: (transfer: TransferRow) => void;
  // settlementRequests: asks the person in the app (informational; only a recorded payment changes balances). Offered only on money owed to me.
  onRequest?: (transfer: TransferRow) => void;
  myParticipantId?: string | null;
}) {
  const t = useTheme();
  // Making the PDF takes a moment: one at a time, and a failure says so (closing the share sheet isn't one; it resolves).
  const [pdf, setPdf] = React.useState<'idle' | 'busy' | 'failed'>('idle');
  const [refuseArmed, setRefuseArmed] = React.useState<string | null>(null);
  const money = (m: number) => formatMoney(m, currencyCode);
  const wrapInput = () => {
    const payer = [...model.people].sort((a, b) => b.paidMinor - a.paidMinor)[0];
    return {
      groupName, totalMinor: model.totalMinor, peopleCount: model.peopleCount, insights: model.insights,
      topCategory: model.byCategory[0] ? { label: model.byCategory[0].label, minor: model.byCategory[0].minor } : null,
      topPayer: payer ? { name: payer.name, paidMinor: payer.paidMinor } : null,
      day: (d: string) => dayLabel(d, today), money,
    };
  };
  const wrapLabels = () => ({ heading: tr("Group wrap-up: {0}"), total: tr("Total"), perPerson: tr("Per person"), days: tr("Days"), biggest: tr("Biggest expense"), priciestDay: tr("Priciest day"), topCategory: tr("Top category"), paidMost: tr("Paid the most") });
  const wrapUp = () => tripWrapUpText(wrapInput(), wrapLabels());
  const sharePdf = () => {
    if (pdf === 'busy') return;
    const html = printableHtml(tripSummaryDoc({
      ...wrapInput(), generatedOn: dayLabel(today, today),
      people: model.people, transfers: model.transfers, categories: model.byCategory,
    }, { ...wrapLabels(), subtitle: tr("Created {0} with MoniSplit"), people: tr("People"), name: tr("Name"), paid: tr("Paid"), share: tr("Share"), balance: tr("Balance"),
      toSettle: tr("To settle"), allSettled: tr("All settled up"), byCategory: tr("By category"), disclaimer: tr("Suggested only. MoniSplit never moves money.") }), locale());
    setPdf('busy');
    shareTripPdf(html).then(() => setPdf('idle'), () => setPdf('failed'));
  };
  const me = model.people.find((person) => person.participantId === myParticipantId);
  const role = (x: TransferRow) => paymentRole(x, myParticipantId, isLinked?.(x.toId) ?? false);
  // The record button for a suggested payment, worded for who is pressing it; hidden while one for the pair waits.
  const recordButton = (x: TransferRow, testID: string, style?: ViewStyle) => {
    if (!onMarkPaid || waitingPaymentFor(model.waiting, x)) return null;
    const amount = money(x.amountMinor);
    const r = role(x);
    const [title, label] = r === 'sender' ? [tr("I paid"), tr("I paid {0} {1}", [x.to, amount])]
      : r === 'receiver' ? [tr("Confirm received"), tr("Confirm you received {0} from {1}", [amount, x.from])]
      : r === 'ask' ? [tr("Ask {0} to confirm", [x.to]), tr("Ask {0} to confirm that {1} paid {2}", [x.to, x.from, amount])]
      : [tr("Mark as paid"), tr("Mark as paid: {0} pays {1} {2}", [x.from, x.to, amount])];
    return <Button title={title} tone="secondary" size="sm" onPress={() => onMarkPaid(x)} accessibilityLabel={label} testID={testID} style={style} />;
  };
  const requestButton = (x: TransferRow, testID: string, style?: ViewStyle) => onRequest && x.toId === myParticipantId ? (
    <Button
      title={tr("Request in app")} tone="secondary" size="sm" onPress={() => onRequest(x)}
      accessibilityLabel={tr("Send {0} a settlement request in the app", [x.from])} testID={testID} style={style}
    />
  ) : null;
  const remindButton = (x: TransferRow, testID: string, style?: ViewStyle) => onRemind && x.fromId !== myParticipantId ? (
    <Button
      title={tr("Remind")} tone="secondary" size="sm" onPress={() => onRemind(x)}
      accessibilityLabel={tr("Send a reminder to {0}", [x.from])} testID={testID} style={style}
    />
  ) : null;
  const next = myTransfers(model.transfers, myParticipantId)[0];
  const nextWaiting = next ? waitingPaymentFor(model.waiting, next) : null;
  const buttonRow = { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } as const;
  // One full-width main action, then the ways to nudge the payer side by side at equal width.
  const paymentActions = (x: TransferRow, prefix: string, paidPrefix: string) => {
    const pair = `${x.fromId}-${x.toId}`;
    const record = recordButton(x, `${paidPrefix}-${pair}`);
    const request = requestButton(x, `${prefix}request-${pair}`, { flex: 1 });
    const remind = remindButton(x, `${prefix}remind-${pair}`, { flex: 1 });
    if (!record && !request && !remind) return null;
    return (
      <View style={{ gap: space.sm }}>
        {record}
        {request || remind ? <View style={{ flexDirection: 'row', gap: space.sm }}>{request}{remind}</View> : null}
      </View>
    );
  };
  if (part === 'top') return (
    <View style={{ gap: space.md }}>
      <Card>
        {me ? (
          <View style={{ gap: space.xs }} accessible accessibilityLabel={me.balanceMinor < 0 ? tr("You owe {0}", [money(-me.balanceMinor)]) : me.balanceMinor > 0 ? tr("You get back {0}", [money(me.balanceMinor)]) : tr("You're settled up")}>
            <Body muted small>{me.balanceMinor < 0 ? tr("You owe") : me.balanceMinor > 0 ? tr("You get back") : tr("Your balance")}</Body>
            <FadeOnChange value={me.balanceMinor}>
              <Text style={[{ color: me.balanceMinor < 0 ? t.bad : me.balanceMinor > 0 ? t.good : t.ink, fontSize: fontSize.hero, fontWeight: '800' }, tabularNums]}>
                {me.balanceMinor === 0 ? tr("You're settled up") : money(Math.abs(me.balanceMinor))}
              </Text>
            </FadeOnChange>
          </View>
        ) : null}
        {/* Group total is supporting information, not a second headline. */}
        <Body muted small>
          {tr("Total spent")}{' '}
          <Text style={[{ color: t.ink, fontWeight: '700' }, tabularNums]} testID="dashboard-total">{money(model.totalMinor)}</Text>
          {` · ${plural(model.peopleCount, 'person', 'people')}`}
        </Body>
        {pendingCount ? (
          <Body small style={{ color: t.warn, fontWeight: '600' }}>
            {tr("↑ Includes {0} saved on this phone, waiting to upload.", [plural(pendingCount, 'change')])}
          </Body>
        ) : null}
      </Card>

      {confirmations.length || next ? (
        <Card>
          <View style={{ gap: 10 }} testID="next-payment">
            <Heading level={3}>{tr("Your next payment")}</Heading>
            {confirmations.map((c) => {
              const amount = c.currencyCode ? formatMoney(c.amountMinor, c.currencyCode) : money(c.amountMinor);
              // "Not received" tells the payer their payment was refused and can't be taken back, so it asks once more.
              const refusing = refuseArmed === c.requestId;
              return (
                <View key={c.requestId} style={{ gap: 6 }} testID={`confirm-payment-${c.requestId}`}>
                  <Body>{refusing
                    ? tr("Tell {0} you did not receive {1}? Their payment won't count, and they are told.", [c.from, amount])
                    : tr("{0} says they paid you {1}", [c.from, amount])}</Body>
                  {onRespond && refusing ? (
                    <View style={buttonRow}>
                      <Button title={tr("Yes, not received")} tone="danger" size="sm" busy={respondBusy === c.requestId} disabled={!!respondBusy}
                        accessibilityLabel={tr("You did not receive {0} from {1}", [amount, c.from])}
                        onPress={() => { setRefuseArmed(null); onRespond(c, false); }} testID={`not-received-confirm-${c.requestId}`} />
                      <Button title={tr("Cancel")} tone="quiet" size="sm" disabled={!!respondBusy} onPress={() => setRefuseArmed(null)} />
                    </View>
                  ) : onRespond ? (
                    <View style={buttonRow}>
                      <Button title={tr("Confirm received")} tone="secondary" size="sm" busy={respondBusy === c.requestId} disabled={!!respondBusy}
                        accessibilityLabel={tr("Confirm you received {0} from {1}", [amount, c.from])}
                        onPress={() => onRespond(c, true)} testID={`confirm-received-${c.requestId}`} />
                      <Button title={tr("Not received")} tone="quiet" size="sm" disabled={!!respondBusy}
                        accessibilityLabel={tr("You did not receive {0} from {1}", [amount, c.from])}
                        onPress={() => setRefuseArmed(c.requestId)} testID={`not-received-${c.requestId}`} />
                    </View>
                  ) : null}
                </View>
              );
            })}
            {next ? (
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
                  <Body style={{ flexShrink: 1 }}>{next.fromId === myParticipantId ? tr("You pay {0}", [next.to]) : tr("{0} pays you", [next.from])}</Body>
                  <Body style={[{ fontWeight: '700' }, tabularNums]}>{money(next.amountMinor)}</Body>
                </View>
                {nextWaiting ? (
                  <Body small muted testID="next-waiting">{isLinked && !isLinked(next.toId)
                    ? tr("You paid {0} {1}. {0} hasn't joined, so a group owner confirms it.", [next.to, money(nextWaiting.amountMinor)])
                    : tr("You paid {0} {1}. Waiting for {0} to confirm.", [next.to, money(nextWaiting.amountMinor)])}</Body>
                ) : null}
                {paymentActions(next, 'next-', 'next-paid')}
              </View>
            ) : null}
          </View>
        </Card>
      ) : null}

      {attention}

      {actions}

      <Collapsible title={tr("See all payments")} summary={model.transfers.length ? plural(model.transfers.length, 'payment') : tr("Everyone is even")} testID="section-settle">
        {model.waiting.length ? (
          // Recorded here, but the receiver hasn't confirmed: not in the balances or payments below yet.
          <View style={{ gap: space.xs }} testID="waiting-payments">
            <Body small style={{ fontWeight: '700' }}>{tr("Waiting for confirmation")}</Body>
            {model.waiting.map((w) => (
              <Body small key={w.expenseId} testID={`waiting-${w.expenseId}`}>
                {w.removal
                  ? tr("Removing {0}'s payment of {2} to {1}. Waiting for {1} to confirm.", [w.from, w.to, money(w.amountMinor)])
                  : isLinked && !isLinked(w.toId)
                  ? tr("{0} paid {1} {2}. {1} hasn't joined, so a group owner confirms it.", [w.from, w.to, money(w.amountMinor)])
                  : tr("{0} paid {1} {2}. Waiting for {1} to confirm.", [w.from, w.to, money(w.amountMinor)])}
              </Body>
            ))}
            <Body muted small>{tr("Balances change once it is confirmed.")}</Body>
          </View>
        ) : null}
        {model.transfers.length ? (
          model.transfers.map((transfer, i) => (
            <View key={`${transfer.fromId}-${transfer.toId}`} style={[{ gap: 6 }, i > 0 && { borderTopWidth: 1, borderTopColor: t.line, paddingTop: space.md }]}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
                <Body style={{ flexShrink: 1 }}>{tr("{0} pays {1}", [transfer.from, transfer.to])}</Body>
                <Body style={{ fontWeight: '700' }}>{money(transfer.amountMinor)}</Body>
              </View>
              {paymentActions(transfer, '', 'mark-paid')}
            </View>
          ))
        ) : (
          <Body muted>{tr("Everyone is even. Nobody needs to pay anyone.")}</Body>
        )}
        <Body muted small>{tr("Suggested payments. MoniSplit never moves money. Mark a payment as paid once it has happened.")}</Body>
      </Collapsible>

      <Heading level={2}>{tr("All expenses")}</Heading>
    </View>
  );
  return (
    <View style={{ gap: space.md }}>
      <Collapsible title={tr("Paid / Share / Balance")} summary={tr("By person")} testID="section-people">
        {model.people.map((p) => (
          <View key={p.participantId} style={{ gap: 2, paddingVertical: space.xs, borderBottomWidth: 1, borderBottomColor: t.line }}>
            <Body style={{ fontWeight: '700' }}>{p.name}</Body>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 2 }}>
              <Body small muted>{tr("Paid {0}", [money(p.paidMinor)])}</Body>
              <Body small muted>{tr("Share {0}", [money(p.shareMinor)])}</Body>
              <Body small style={{ color: p.balanceMinor < 0 ? t.bad : p.balanceMinor > 0 ? t.good : t.ink2, fontWeight: '700' }}>
                {p.balanceMinor > 0 ? tr("Gets back {0}", [money(p.balanceMinor)]) : p.balanceMinor < 0 ? tr("Owes {0}", [money(-p.balanceMinor)]) : tr("Even")}
              </Body>
            </View>
          </View>
        ))}
      </Collapsible>

      <Collapsible title={tr("Where it went")} summary={model.byCategory.length ? plural(model.byCategory.length, 'category', 'categories') : tr("Nothing yet")} testID="section-categories">
        <Bars rows={model.byCategory} money={money} empty={tr("Add an expense to see categories.")} />
      </Collapsible>

      <Collapsible title={tr("Spending by day")} summary={model.byDay.length ? plural(model.byDay.length, 'day') : tr("Nothing yet")} testID="section-days">
        <Bars rows={model.byDay.map((r) => ({ ...r, label: dayLabel(r.key, today) }))} money={money} empty={tr("Add an expense to see daily spending.")} />
      </Collapsible>

      {model.insights.largest.length ? (
        <Collapsible title={tr("Highlights")} summary={tr("{0} a day", [money(model.insights.perDayMinor)])} testID="section-insights">
          <Body>{tr("{0} a day over {1}", [money(model.insights.perDayMinor), plural(model.insights.dayCount, 'day')])}</Body>
          {model.peopleCount > 1 ? <Body>{tr("{0} per person", [money(model.insights.perPersonMinor)])}</Body> : null}
          {model.insights.topMerchants.length ? (
            <>
              <Heading level={3}>{tr("Most spent at")}</Heading>
              {model.insights.topMerchants.map((m) => (
                <Row key={m.key} label={m.label} detail={plural(m.count, 'time')} amount={money(m.minor)} />
              ))}
            </>
          ) : null}
          <Heading level={3}>{tr("Biggest expenses")}</Heading>
          {model.insights.largest.map((e) => (
            <Row key={e.expenseId} label={e.label || tr("No description")} detail={dayLabel(e.date, today)} amount={money(e.minor)} />
          ))}
          <Button title={tr("Share group wrap-up")} tone="secondary" testID="share-wrap-up" onPress={() => void Share.share({ message: wrapUp() }).catch(() => undefined)} />
          {pdf === 'failed' ? <Notice tone="bad">{tr("Couldn't make the group PDF. Try again.")}</Notice> : null}
          <Button title={pdf === 'failed' ? tr("Try again") : tr("Share group PDF")} tone="secondary" testID="share-trip-pdf" onPress={sharePdf}
            busy={pdf === 'busy'} disabled={pdf === 'busy'} />
        </Collapsible>
      ) : null}

      {model.lateJoiners.length ? (
        <Collapsible title={tr("People who joined later")} summary={plural(model.lateJoiners.length, 'person', 'people')} testID="section-late">
          {model.lateJoiners.map((p) => (
            <View key={p.participantId} style={{ gap: 6 }}>
              <Body>{tr("{0} shares from {1}", [p.name, dayLabel(p.from, today)])}</Body>
              {onShareEarlier ? (
                <Button title={tr("Share earlier costs too")} tone="secondary" onPress={() => onShareEarlier(p.participantId)} testID={`late-${p.participantId}-earlier`} />
              ) : null}
            </View>
          ))}
        </Collapsible>
      ) : null}

    </View>
  );
}

// One insight line read as a single phrase by screen readers.
function Row({ label, detail, amount }: { label: string; detail: string; amount: string }) {
  return (
    <View accessible accessibilityLabel={`${label}, ${detail}, ${amount}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
      <View style={{ flexShrink: 1 }}>
        <Body small>{label}</Body>
        <Body small muted>{detail}</Body>
      </View>
      <Body small style={{ fontWeight: '700' }}>{amount}</Body>
    </View>
  );
}

// Text-labelled bars: the value is always written out, not shown by length alone.
export function Bars({ rows, money, empty }: { rows: readonly BarRow[]; money: (m: number) => string; empty: string }) {
  const t = useTheme();
  if (!rows.length) return <Body muted>{empty}</Body>;
  return (
    <View style={{ gap: 10 }}>
      {rows.map((r, i) => (
        <View key={r.key} accessible accessibilityLabel={`${r.label}, ${money(r.minor)}`} style={{ gap: space.xs }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
            <Body small style={{ flexShrink: 1 }}>{r.label}</Body>
            <Body small style={{ fontWeight: '700' }}>{money(r.minor)}</Body>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: t.surface2 }}>
            <View style={{ height: 8, borderRadius: 4, width: `${Math.max(2, r.fraction * 100)}%`, backgroundColor: t.chart[i % t.chart.length] }} />
          </View>
        </View>
      ))}
    </View>
  );
}
