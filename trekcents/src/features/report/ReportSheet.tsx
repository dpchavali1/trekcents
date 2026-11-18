import { locale, tr } from '../../i18n/index';
// Group report (docs/GROUP_REPORT_PLAN.md): Summary / By person / Charts / Expenses, all from buildGroupReport.
// One sheet: tapping a person, expense or chart opens its detail inside this sheet with a Back button, because a
// second native Modal can land behind the first on Android (see Sheet's `takeover`).
import React, { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Sheet } from '../../components/Sheet';
import { Body, Button, Card, Chip, ChipRow, Heading } from '../../components/ui';
import type { LocalDate } from '../../domain/dates';
import { buildGroupReport, type GroupReport, type ReportExpense, type ReportPerson, type ReportSplit } from '../../domain/report';
import type { ParticipantDoc } from '../../domain/schema';
import { formatMoney } from '../../i18n/money';
import { type as fontSize, tabularNums, TOUCH, useTheme, space } from '../../theme';
import { categoryLabel } from '../dashboard/dashboardModel';
import { dayLabel, plural } from '../format';
import { DayBars, Doughnut, GroupedBars } from './charts';

type Section = 'summary' | 'people' | 'charts' | 'expenses';
type Detail =
  | { kind: 'person'; id: string }
  | { kind: 'expense'; id: string }
  | { kind: 'list'; title: string; ids: readonly string[] };

export interface ReportSheetProps {
  visible: boolean;
  onClose: () => void;
  currencyCode: string;
  accountingStartDate: LocalDate;
  today: LocalDate;
  participants: readonly ParticipantDoc[];
  expenses: readonly ReportExpense[];
  customCategories: ReadonlyMap<string, string>;
}

export function ReportSheet(props: ReportSheetProps) {
  const { visible, onClose, currencyCode, accountingStartDate, participants, expenses } = props;
  const report = useMemo(
    () => (visible ? buildGroupReport(expenses, participants, accountingStartDate) : null),
    [visible, expenses, participants, accountingStartDate],
  );
  const [section, setSection] = useState<Section>('summary');
  const [stack, setStack] = useState<Detail[]>([]);
  const close = () => {
    setStack([]);
    onClose();
  };
  if (!report) return null;
  const detail = stack[stack.length - 1];
  const open = (d: Detail) => setStack((s) => [...s, d]);
  const ctx: Ctx = {
    report,
    money: (m: number) => formatMoney(m, currencyCode),
    name: (id: string) => {
      const p = participants.find((x) => x.participantId === id);
      return p ? (p.leftDate ? tr('{0} (left)', [p.displayName]) : p.displayName) : '?';
    },
    category: (id: string) => categoryLabel(id, props.customCategories),
    day: (d: LocalDate) => dayLabel(d, props.today),
    open,
  };
  const sections: [Section, string][] = [['summary', tr('Summary')], ['people', tr('By person')], ['charts', tr('Charts')], ['expenses', tr('Expenses')]];
  return (
    <Sheet visible={visible} title={tr('Group report')} onClose={close} testID="report">
      {detail ? (
        <>
          <Button title={tr('Back')} icon="chevronLeft" tone="secondary" size="sm" onPress={() => setStack((s) => s.slice(0, -1))} testID="report-back" />
          {detail.kind === 'person' ? <PersonDetail ctx={ctx} person={report.people.find((p) => p.participantId === detail.id)!} />
            : detail.kind === 'expense' ? <ExpenseDetail ctx={ctx} split={report.expenses.find((e) => e.expenseId === detail.id)!} />
            : <ListDetail ctx={ctx} title={detail.title} ids={detail.ids} />}
        </>
      ) : (
        <>
          <ChipRow>
            {sections.map(([key, label]) => (
              <Chip key={key} label={label} selected={section === key} onPress={() => setSection(key)} testID={`report-section-${key}`} />
            ))}
          </ChipRow>
          {section === 'summary' ? <SummaryView ctx={ctx} />
            : section === 'people' ? <PeopleView ctx={ctx} />
            : section === 'charts' ? <ChartsView ctx={ctx} />
            : <ExpensesView ctx={ctx} />}
        </>
      )}
    </Sheet>
  );
}

interface Ctx {
  report: GroupReport;
  money: (m: number) => string;
  name: (id: string) => string;
  category: (id: string) => string;
  day: (d: LocalDate) => string;
  open: (d: Detail) => void;
}

const percent = (f: number) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 0 }).format(f);
const names = (ctx: Ctx, ids: readonly string[]) => ids.map(ctx.name).join(', ');

function finalText(ctx: Ctx, p: ReportPerson) {
  return p.final === 'pay' ? tr('Pay {0}', [ctx.money(-p.balanceMinor)]) : p.final === 'get' ? tr('Get {0}', [ctx.money(p.balanceMinor)]) : tr('Settled');
}

// "Paid ₹10.00 · Share ₹30.00 · Payments sent ₹20.00": with the balance these add up (paid - share + sent - received).
function amountParts(ctx: Ctx, p: ReportPerson) {
  return [
    tr('Paid {0}', [ctx.money(p.paidMinor)]),
    tr('Share {0}', [ctx.money(p.shareMinor)]),
    ...(p.paymentsSentMinor ? [tr('Payments sent {0}', [ctx.money(p.paymentsSentMinor)])] : []),
    ...(p.paymentsReceivedMinor ? [tr('Payments received {0}', [ctx.money(p.paymentsReceivedMinor)])] : []),
  ];
}

function FinalLabel({ ctx, person }: { ctx: Ctx; person: ReportPerson }) {
  const t = useTheme();
  const color = person.final === 'pay' ? t.bad : person.final === 'get' ? t.good : t.ink2;
  return <Body style={[{ color, fontWeight: '700' }, tabularNums]}>{finalText(ctx, person)}</Body>;
}

// A full-width tappable row: one phrase for screen readers.
function TapRow({ label, onPress, testID, children }: { label: string; onPress: () => void; testID?: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({ minHeight: TOUCH, paddingVertical: 6, gap: 2, borderBottomWidth: 1, borderBottomColor: t.line, opacity: pressed ? 0.7 : 1 })}
    >
      {children}
    </Pressable>
  );
}

// "Shared by A, B · ₹20.00 each", or each person's amount when the shares differ.
function sharedBy(ctx: Ctx, s: ReportSplit) {
  return s.unequal
    ? tr('Shared by {0}', [s.shares.map((x) => `${ctx.name(x.participantId)} ${ctx.money(x.minor)}`).join(', ')])
    : `${tr('Shared by {0}', [names(ctx, s.shares.map((x) => x.participantId))])} · ${tr('{0} each', [ctx.money(s.shares[0]?.minor ?? 0)])}`;
}

function ExpenseRow({ ctx, split }: { ctx: Ctx; split: ReportSplit }) {
  const t = useTheme();
  const desc = split.description || tr('No description');
  const paidBy = tr('Paid by {0}', [names(ctx, split.payers.map((p) => p.participantId))]);
  return (
    <TapRow label={`${desc}, ${ctx.money(split.amountMinor)}, ${ctx.day(split.date)}, ${paidBy}`} onPress={() => ctx.open({ kind: 'expense', id: split.expenseId })} testID={`report-expense-${split.expenseId}`}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
        <Body style={{ flexShrink: 1, fontWeight: '600' }}>{desc}</Body>
        <Body style={[{ fontWeight: '700' }, tabularNums]}>{ctx.money(split.amountMinor)}</Body>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.sm }}>
        <Body small muted>{`${ctx.day(split.date)} · ${paidBy}`}</Body>
        {split.special ? (
          <Text style={{ color: t.accent, backgroundColor: t.accentSoft, fontSize: fontSize.small, fontWeight: '600', paddingHorizontal: space.sm, borderRadius: 999 }}>
            {plural(split.shares.length, 'person', 'people')}
          </Text>
        ) : null}
      </View>
    </TapRow>
  );
}

function SummaryView({ ctx }: { ctx: Ctx }) {
  const t = useTheme();
  const { report: r } = ctx;
  return (
    <>
      <Card>
        <Body muted small>{tr('Total spent')}</Body>
        <Text style={[{ color: t.ink, fontSize: fontSize.title, fontWeight: '800' }, tabularNums]} testID="report-total">{ctx.money(r.totalMinor)}</Text>
        {r.byCategory.length ? (
          <Body small muted>{r.byCategory.map((b) => `${ctx.category(b.key)} ${percent(b.fraction)}`).join(' · ')}</Body>
        ) : null}
      </Card>

      <Heading level={3}>{tr('By person')}</Heading>
      <View>
        {r.people.map((p) => (
          <TapRow key={p.participantId} label={[ctx.name(p.participantId), ...amountParts(ctx, p), finalText(ctx, p)].join(', ')} onPress={() => ctx.open({ kind: 'person', id: p.participantId })} testID={`report-person-${p.participantId}`}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
              <Body style={{ fontWeight: '700', flexShrink: 1 }}>{ctx.name(p.participantId)}</Body>
              <FinalLabel ctx={ctx} person={p} />
            </View>
            <Body small muted>{amountParts(ctx, p).join(' · ')}</Body>
          </TapRow>
        ))}
      </View>

      <Heading level={3}>{tr('Who pays whom')}</Heading>
      {r.transfers.length ? (
        r.transfers.map((x) => (
          <View key={`${x.fromParticipantId}-${x.toParticipantId}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
            <Body style={{ flexShrink: 1 }}>{tr('{0} pays {1}', [ctx.name(x.fromParticipantId), ctx.name(x.toParticipantId)])}</Body>
            <Body style={{ fontWeight: '700' }}>{ctx.money(x.amountMinor)}</Body>
          </View>
        ))
      ) : (
        <Body muted>{tr('Everyone is even. Nobody needs to pay anyone.')}</Body>
      )}

      {r.payments.length ? (
        <>
          <Heading level={3}>{tr('Payments')}</Heading>
          <Body small muted>{tr('Payments between members. They are already counted in each balance.')}</Body>
          {r.payments.map((x) => (
            <View key={x.expenseId} testID={`report-payment-${x.expenseId}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.sm }}>
              <View style={{ flexShrink: 1 }}>
                <Body>{tr('{0} paid {1}', [ctx.name(x.fromParticipantId), ctx.name(x.toParticipantId)])}</Body>
                <Body small muted>{ctx.day(x.date)}</Body>
              </View>
              <Body style={[{ fontWeight: '700' }, tabularNums]}>{ctx.money(x.amountMinor)}</Body>
            </View>
          ))}
        </>
      ) : null}

      {r.expenseCount ? (
        <>
          <Heading level={3}>{tr('Good to know')}</Heading>
          {r.callouts.map((s) => (
            <TapRow key={s.expenseId} label={`${s.description || tr('No description')}, ${ctx.money(s.amountMinor)}`} onPress={() => ctx.open({ kind: 'expense', id: s.expenseId })} testID={`report-callout-${s.expenseId}`}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
                <Body style={{ flexShrink: 1, fontWeight: '600' }}>{s.description || tr('No description')}</Body>
                <Body style={{ fontWeight: '700' }}>{ctx.money(s.amountMinor)}</Body>
              </View>
              <Body small muted>{tr('Paid by {0}', [names(ctx, s.payers.map((p) => p.participantId))])}</Body>
              <Body small>{sharedBy(ctx, s)}</Body>
              {s.notCharged.length ? <Body small style={{ color: t.warn }}>{tr('Not charged: {0}', [names(ctx, s.notCharged)])}</Body> : null}
            </TapRow>
          ))}
          {r.callouts.length && r.equalCount ? (
            <Body>{tr('Everything else ({0}) was split equally among everyone.', [plural(r.equalCount, 'expense')])}</Body>
          ) : !r.callouts.length ? (
            <Body>{tr('Every expense was split equally among everyone.')}</Body>
          ) : null}
          {r.highestSpender ? (
            <Body>{tr('{0} paid the most: {1} ({2} of the total)', [ctx.name(r.highestSpender.participantId), ctx.money(r.highestSpender.paidMinor), percent(r.highestSpender.fraction)])}</Body>
          ) : null}
          {r.nonPayers.length ? <Body>{tr('Paid nothing: {0}', [names(ctx, r.nonPayers)])}</Body> : null}
        </>
      ) : null}
    </>
  );
}

function PeopleView({ ctx }: { ctx: Ctx }) {
  const byPaid = [...ctx.report.people].sort((a, b) => b.paidMinor - a.paidMinor);
  const [selected, setSelected] = useState(byPaid[0]?.participantId);
  const person = byPaid.find((p) => p.participantId === selected);
  return (
    <>
      <ChipRow>
        {byPaid.map((p) => (
          <Chip key={p.participantId} label={ctx.name(p.participantId)} selected={p.participantId === selected} onPress={() => setSelected(p.participantId)} testID={`report-chip-${p.participantId}`} />
        ))}
      </ChipRow>
      {person ? (
        <>
          <Heading level={3}>{tr('Expenses {0} paid', [ctx.name(person.participantId)])}</Heading>
          <PaidList ctx={ctx} person={person} />
          <Button title={tr('How it adds up')} tone="secondary" size="sm" onPress={() => ctx.open({ kind: 'person', id: person.participantId })} testID="report-how" />
        </>
      ) : null}
    </>
  );
}

function PaidList({ ctx, person }: { ctx: Ctx; person: ReportPerson }) {
  if (!person.paid.length) return <Body muted>{tr('Paid nothing: {0}', [ctx.name(person.participantId)])}</Body>;
  return (
    <View>
      {person.paid.map((x) => {
        const s = ctx.report.expenses.find((e) => e.expenseId === x.expenseId)!;
        return <ExpenseRow key={x.expenseId} ctx={ctx} split={{ ...s, amountMinor: x.minor }} />;
      })}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: space.sm }}>
        <Body style={{ fontWeight: '700' }}>{tr('Total')}</Body>
        <Body style={[{ fontWeight: '700' }, tabularNums]}>{ctx.money(person.paidMinor)}</Body>
      </View>
    </View>
  );
}

function ChartsView({ ctx }: { ctx: Ctx }) {
  const { report: r } = ctx;
  if (!r.expenseCount) return <Body muted>{tr('Nothing yet')}</Body>;
  const list = (title: string, ids: readonly string[]) => ctx.open({ kind: 'list', title, ids });
  return (
    <>
      <Heading level={3}>{tr('Where it went')}</Heading>
      <Doughnut
        rows={r.byCategory.map((b) => ({ key: b.key, label: ctx.category(b.key), value: `${ctx.money(b.minor)} · ${percent(b.fraction)}`, minor: b.minor }))}
        onPress={(key) => list(ctx.category(key), r.byCategory.find((b) => b.key === key)!.expenseIds)}
        testID="report-categories"
      />
      <Heading level={3}>{tr('Paid vs share')}</Heading>
      <GroupedBars
        rows={r.people.map((p) => ({
          key: p.participantId, label: ctx.name(p.participantId), paidMinor: p.paidMinor, shareMinor: p.shareMinor,
          paid: tr('Paid {0}', [ctx.money(p.paidMinor)]), share: tr('Share {0}', [ctx.money(p.shareMinor)]),
        }))}
        paidLabel={tr('Paid')}
        shareLabel={tr('Share')}
        onPress={(id) => ctx.open({ kind: 'person', id })}
        testID="report-people"
      />
      <Heading level={3}>{tr('Spending by day')}</Heading>
      <DayBars
        rows={r.byDay.map((b) => ({ key: b.key, label: ctx.day(b.key), value: ctx.money(b.minor), minor: b.minor }))}
        onPress={(key) => list(ctx.day(key), r.byDay.find((b) => b.key === key)!.expenseIds)}
        testID="report-days"
      />
    </>
  );
}

function ExpensesView({ ctx }: { ctx: Ctx }) {
  const [category, setCategory] = useState<string | null>(null);
  const shown = ctx.report.expenses.filter((e) => category === null || e.categoryId === category);
  return (
    <>
      <ChipRow>
        <Chip label={tr('All')} selected={category === null} onPress={() => setCategory(null)} testID="report-filter-all" />
        {ctx.report.byCategory.map((b) => (
          <Chip key={b.key} label={ctx.category(b.key)} selected={category === b.key} onPress={() => setCategory(b.key)} testID={`report-filter-${b.key}`} />
        ))}
      </ChipRow>
      {shown.length ? <View>{shown.map((s) => <ExpenseRow key={s.expenseId} ctx={ctx} split={s} />)}</View> : <Body muted>{tr('Nothing yet')}</Body>}
    </>
  );
}

function ListDetail({ ctx, title, ids }: { ctx: Ctx; title: string; ids: readonly string[] }) {
  const rows = ctx.report.expenses.filter((e) => ids.includes(e.expenseId));
  return (
    <>
      <Heading level={3}>{title}</Heading>
      <View>{rows.map((s) => <ExpenseRow key={s.expenseId} ctx={ctx} split={s} />)}</View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Body style={{ fontWeight: '700' }}>{tr('Total')}</Body>
        <Body style={[{ fontWeight: '700' }, tabularNums]}>{ctx.money(rows.reduce((n, s) => n + s.amountMinor, 0))}</Body>
      </View>
    </>
  );
}

function AmountLine({ label, amount, strong }: { label: string; amount: string; strong?: boolean }) {
  return (
    <View accessible accessibilityLabel={`${label}, ${amount}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
      <Body style={{ flexShrink: 1, fontWeight: strong ? '700' : '400' }}>{label}</Body>
      <Body style={[{ fontWeight: '700' }, tabularNums]}>{amount}</Body>
    </View>
  );
}

function ExpenseDetail({ ctx, split: s }: { ctx: Ctx; split: ReportSplit }) {
  return (
    <>
      <Heading level={3}>{s.description || tr('No description')}</Heading>
      <Body muted>{`${ctx.day(s.date)} · ${ctx.category(s.categoryId)}`}</Body>
      <AmountLine label={tr('Total')} amount={ctx.money(s.amountMinor)} strong />
      <Heading level={3}>{tr('Paid')}</Heading>
      {s.payers.map((p) => <AmountLine key={p.participantId} label={ctx.name(p.participantId)} amount={ctx.money(p.minor)} />)}
      <Heading level={3}>{tr('Split')}</Heading>
      {s.shares.map((p) => <AmountLine key={p.participantId} label={ctx.name(p.participantId)} amount={ctx.money(p.minor)} />)}
      {s.notCharged.length ? <Body muted>{tr('Not charged: {0}', [names(ctx, s.notCharged)])}</Body> : null}
    </>
  );
}

function PersonDetail({ ctx, person: p }: { ctx: Ctx; person: ReportPerson }) {
  return (
    <>
      <Heading level={3}>{ctx.name(p.participantId)}</Heading>
      <Heading level={3}>{tr('How it adds up')}</Heading>
      <AmountLine label={tr('Share')} amount={ctx.money(p.shareMinor)} />
      <AmountLine label={tr('Paid')} amount={ctx.money(p.paidMinor)} />
      {p.paymentsSentMinor ? <AmountLine label={tr('Already paid back')} amount={ctx.money(p.paymentsSentMinor)} /> : null}
      {p.paymentsReceivedMinor ? <AmountLine label={tr('Already received')} amount={ctx.money(p.paymentsReceivedMinor)} /> : null}
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <FinalLabel ctx={ctx} person={p} />
      </View>
      <Heading level={3}>{tr('Expenses {0} paid', [ctx.name(p.participantId)])}</Heading>
      <PaidList ctx={ctx} person={p} />
      <Heading level={3}>{tr('Their share of each expense')}</Heading>
      {p.shares.length ? (
        <View>
          {p.shares.map((x) => {
            const s = ctx.report.expenses.find((e) => e.expenseId === x.expenseId)!;
            const desc = s.description || tr('No description');
            return (
              <TapRow key={x.expenseId} label={`${desc}, ${ctx.money(x.minor)}`} onPress={() => ctx.open({ kind: 'expense', id: x.expenseId })} testID={`report-share-${x.expenseId}`}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.sm }}>
                  <Body style={{ flexShrink: 1 }}>{desc}</Body>
                  <Body style={[{ fontWeight: '700' }, tabularNums]}>{ctx.money(x.minor)}</Body>
                </View>
                <Body small muted>{`${ctx.day(s.date)} · ${tr('Total')} ${ctx.money(s.amountMinor)}`}</Body>
              </TapRow>
            );
          })}
        </View>
      ) : <Body muted>{tr('Nothing yet')}</Body>}
    </>
  );
}
