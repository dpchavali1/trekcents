import { useMemo, useState } from 'react';
import type { Participant } from '../../../src/domain/allocate';
import type { LocalDate } from '../../../src/domain/dates';
import { buildGroupReport, type GroupReport as Model, type ReportExpense, type ReportPerson, type ReportSplit } from '../../../src/domain/report';
import { t } from '../i18n';

// Group report on the web (docs/GROUP_REPORT_PLAN.md step 3): the same model and views as the phone's ReportSheet.
// Sub-views are toggle buttons, not a second tablist inside the page's tabs. Tapping a person, expense or chart row
// opens its detail in place with a Back button. Every chart is followed by buttons that carry its values in words.

type View = 'summary' | 'people' | 'charts' | 'expenses';
type Detail = { kind: 'person'; id: string } | { kind: 'expense'; id: string } | { kind: 'list'; title: string; ids: readonly string[] };

interface Ctx {
  r: Model;
  money: (m: number) => string;
  name: (id: string) => string;
  category: (id: string) => string;
  open: (d: Detail) => void;
}

const percent = (f: number) => new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 }).format(f);
const names = (c: Ctx, ids: readonly string[]) => ids.map(c.name).join(', ');
const desc = (s: ReportSplit) => s.description || t('No description');
const plural = (n: number, one: string, many: string) => t(n === 1 ? one : many, [n]);

export function GroupReport({
  participants,
  expenses,
  accountingStartDate,
  money,
  category,
}: {
  participants: readonly (Participant & { leftDate?: string })[];
  expenses: readonly ReportExpense[];
  accountingStartDate: LocalDate;
  money: (m: number) => string;
  category: (id: string) => string;
}) {
  const r = useMemo(() => buildGroupReport(expenses, participants, accountingStartDate), [expenses, participants, accountingStartDate]);
  const [view, setView] = useState<View>('summary');
  const [stack, setStack] = useState<Detail[]>([]);
  const c: Ctx = {
    r, money, category,
    name: (id) => {
      const p = participants.find((x) => x.participantId === id);
      return p ? (p.leftDate ? t('{0} (left)', [p.displayName]) : p.displayName) : '?';
    },
    open: (d) => setStack((s) => [...s, d]),
  };
  const detail = stack[stack.length - 1];
  const views: [View, string][] = [['summary', t('Summary')], ['people', t('By person')], ['charts', t('Charts')], ['expenses', t('Expenses')]];
  return (
    <section className="card stack full report" aria-labelledby="report-title">
      <h2 id="report-title" className="section">{t('Group report')}</h2>
      {detail ? (
        <>
          <div><button type="button" className="btn secondary" onClick={() => setStack((s) => s.slice(0, -1))}>{t('Back')}</button></div>
          {detail.kind === 'person' ? <PersonDetail c={c} p={r.people.find((p) => p.participantId === detail.id)!} />
            : detail.kind === 'expense' ? <ExpenseDetail c={c} s={r.expenses.find((e) => e.expenseId === detail.id)!} />
            : <ListDetail c={c} title={detail.title} ids={detail.ids} />}
        </>
      ) : (
        <>
          <div className="report-views" role="group" aria-label={t('Group report')}>
            {views.map(([key, label]) => (
              <button key={key} type="button" className="help-chip" aria-pressed={view === key} onClick={() => setView(key)}>{label}</button>
            ))}
          </div>
          {view === 'summary' ? <Summary c={c} /> : view === 'people' ? <People c={c} /> : view === 'charts' ? <Charts c={c} /> : <Expenses c={c} />}
        </>
      )}
    </section>
  );
}

const finalText = (c: Ctx, p: ReportPerson) =>
  p.final === 'pay' ? t('Pay {0}', [c.money(-p.balanceMinor)]) : p.final === 'get' ? t('Get {0}', [c.money(p.balanceMinor)]) : t('Settled');
// Repayments sent and received: with paid and share they add up to the balance (paid - share + sent - received).
const paymentParts = (c: Ctx, p: ReportPerson) => [
  ...(p.paymentsSentMinor ? [t('Payments sent {0}', [c.money(p.paymentsSentMinor)])] : []),
  ...(p.paymentsReceivedMinor ? [t('Payments received {0}', [c.money(p.paymentsReceivedMinor)])] : []),
];
const Final = ({ c, p }: { c: Ctx; p: ReportPerson }) => <strong className={`report-final ${p.final}`}>{finalText(c, p)}</strong>;

function sharedBy(c: Ctx, s: ReportSplit) {
  return s.unequal
    ? t('Shared by {0}', [s.shares.map((x) => `${c.name(x.participantId)} ${c.money(x.minor)}`).join(', ')])
    : `${t('Shared by {0}', [names(c, s.shares.map((x) => x.participantId))])} · ${t('{0} each', [c.money(s.shares[0]?.minor ?? 0)])}`;
}

function ExpenseRows({ c, rows }: { c: Ctx; rows: readonly ReportSplit[] }) {
  return (
    <ul className="report-rows">
      {rows.map((s) => (
        <li key={s.expenseId}>
          <button type="button" className="report-row" onClick={() => c.open({ kind: 'expense', id: s.expenseId })}>
            <span className="report-row-main"><strong>{desc(s)}</strong><strong>{c.money(s.amountMinor)}</strong></span>
            <small>
              {s.date} · {t('Paid by {0}', [names(c, s.payers.map((p) => p.participantId))])}
              {s.special && <> <span className="chip">{plural(s.shares.length, '{0} person', '{0} people')}</span></>}
            </small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Summary({ c }: { c: Ctx }) {
  const { r } = c;
  const hasPayments = r.payments.length > 0;
  return (
    <>
      <div className="summary-tile">
        <span>{t('Total spent')}</span>
        <strong data-testid="report-total">{c.money(r.totalMinor)}</strong>
        {r.byCategory.length > 0 && <small>{r.byCategory.map((b) => `${c.category(b.key)} ${percent(b.fraction)}`).join(' · ')}</small>}
      </div>
      <div className="scroll-x" role="region" aria-label={t('Summary')} tabIndex={0}>
      <table className="report-table">
        <thead><tr><th scope="col">{t('Name')}</th><th scope="col">{t('Paid')}</th><th scope="col">{t('Share')}</th>{hasPayments && <th scope="col">{t('Payments')}</th>}<th scope="col">{t('Balance')}</th></tr></thead>
        <tbody>
          {r.people.map((p) => (
            <tr key={p.participantId}>
              <th scope="row"><button type="button" className="link-btn" onClick={() => c.open({ kind: 'person', id: p.participantId })}>{c.name(p.participantId)}</button></th>
              <td>{c.money(p.paidMinor)}</td>
              <td>{c.money(p.shareMinor)}</td>
              {hasPayments && <td>{paymentParts(c, p).map((x, i) => <div key={i}>{x}</div>)}{paymentParts(c, p).length ? null : '–'}</td>}
              <td><Final c={c} p={p} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <h3>{t('Who pays whom')}</h3>
      {r.transfers.length ? (
        <ul className="list">{r.transfers.map((x) => <li key={`${x.fromParticipantId}-${x.toParticipantId}`}>{t('{0} pays {1}', [c.name(x.fromParticipantId), c.name(x.toParticipantId)])}: <strong>{c.money(x.amountMinor)}</strong></li>)}</ul>
      ) : <p>{t('Everyone is even. Nobody needs to pay anyone.')}</p>}
      {hasPayments && <>
        <h3>{t('Payments')}</h3>
        <p className="muted">{t('Payments between members. They are already counted in each balance.')}</p>
        <ul className="list">{r.payments.map((x) => <li key={x.expenseId} data-testid={`payment-${x.expenseId}`}>{x.date} · {t('{0} paid {1}', [c.name(x.fromParticipantId), c.name(x.toParticipantId)])}: <strong>{c.money(x.amountMinor)}</strong></li>)}</ul>
      </>}
      {r.expenseCount > 0 && <>
        <h3>{t('Good to know')}</h3>
        <ul className="report-rows">
          {r.callouts.map((s) => (
            <li key={s.expenseId} data-testid={`callout-${s.expenseId}`}>
              <button type="button" className="report-row" onClick={() => c.open({ kind: 'expense', id: s.expenseId })}>
                <span className="report-row-main"><strong>{desc(s)}</strong><strong>{c.money(s.amountMinor)}</strong></span>
                <small>{t('Paid by {0}', [names(c, s.payers.map((p) => p.participantId))])}</small>
                <span>{sharedBy(c, s)}</span>
                {s.notCharged.length > 0 && <span className="report-warn">{t('Not charged: {0}', [names(c, s.notCharged)])}</span>}
              </button>
            </li>
          ))}
        </ul>
        {r.callouts.length > 0 && r.equalCount > 0 && <p>{t('Everything else ({0}) was split equally among everyone.', [plural(r.equalCount, '{0} expense', '{0} expenses')])}</p>}
        {r.callouts.length === 0 && <p>{t('Every expense was split equally among everyone.')}</p>}
        {r.highestSpender && <p>{t('{0} paid the most: {1} ({2} of the total)', [c.name(r.highestSpender.participantId), c.money(r.highestSpender.paidMinor), percent(r.highestSpender.fraction)])}</p>}
        {r.nonPayers.length > 0 && <p>{t('Paid nothing: {0}', [names(c, r.nonPayers)])}</p>}
      </>}
    </>
  );
}

function PaidList({ c, p }: { c: Ctx; p: ReportPerson }) {
  if (!p.paid.length) return <p>{t('Paid nothing: {0}', [c.name(p.participantId)])}</p>;
  const rows = p.paid.map((x) => ({ ...c.r.expenses.find((e) => e.expenseId === x.expenseId)!, amountMinor: x.minor }));
  return <><ExpenseRows c={c} rows={rows} /><p className="report-total-line"><strong>{t('Total')}</strong><strong>{c.money(p.paidMinor)}</strong></p></>;
}

function People({ c }: { c: Ctx }) {
  const byPaid = [...c.r.people].sort((a, b) => b.paidMinor - a.paidMinor);
  const [sel, setSel] = useState(byPaid[0]?.participantId);
  const p = byPaid.find((x) => x.participantId === sel);
  return (
    <>
      <div className="report-views" role="group" aria-label={t('By person')}>
        {byPaid.map((x) => <button key={x.participantId} type="button" className="help-chip" aria-pressed={x.participantId === sel} onClick={() => setSel(x.participantId)}>{c.name(x.participantId)}</button>)}
      </div>
      {p && <>
        <h3>{t('Expenses {0} paid', [c.name(p.participantId)])}</h3>
        <PaidList c={c} p={p} />
        <div><button type="button" className="btn secondary" onClick={() => c.open({ kind: 'person', id: p.participantId })}>{t('How it adds up')}</button></div>
      </>}
    </>
  );
}

function ValueButtons({ rows, onPick, swatches }: { rows: { key: string; label: string; value: string }[]; onPick: (key: string) => void; swatches?: boolean }) {
  return (
    <ul className="report-rows">
      {rows.map((x, i) => (
        <li key={x.key}>
          <button type="button" className="report-row report-legend" onClick={() => onPick(x.key)}>
            <span className="report-row-main">
              <span>{swatches && <span className="swatch" aria-hidden="true" style={{ background: `var(--chart-${i % 7})` }} />}{x.label}</span>
              <strong>{x.value}</strong>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Doughnut({ rows }: { rows: { key: string; minor: number }[] }) {
  const size = 160, stroke = 28, r = (size - stroke) / 2, circ = 2 * Math.PI * r;
  const total = rows.reduce((n, x) => n + x.minor, 0);
  let offset = 0;
  return (
    <svg className="report-doughnut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface2)" strokeWidth={stroke} />
      {total > 0 && rows.map((x, i) => {
        const len = (x.minor / total) * circ;
        const el = <circle key={x.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`var(--chart-${i % 7})`} strokeWidth={stroke}
          strokeDasharray={`${len} ${circ - len}`} strokeDashoffset={-offset} transform={`rotate(-90 ${size / 2} ${size / 2})`} />;
        offset += len;
        return el;
      })}
    </svg>
  );
}

function Charts({ c }: { c: Ctx }) {
  const { r } = c;
  if (!r.expenseCount) return <p>{t('Nothing yet')}</p>;
  const list = (title: string, ids: readonly string[]) => c.open({ kind: 'list', title, ids });
  const max = Math.max(1, ...r.people.flatMap((p) => [p.paidMinor, p.shareMinor]));
  const dayMax = Math.max(1, ...r.byDay.map((b) => b.minor));
  const slot = 100 / Math.max(1, r.byDay.length);
  return (
    <>
      <h3>{t('Where it went')}</h3>
      <Doughnut rows={r.byCategory.map((b) => ({ key: b.key, minor: b.minor }))} />
      <ValueButtons swatches rows={r.byCategory.map((b) => ({ key: b.key, label: c.category(b.key), value: `${c.money(b.minor)} · ${percent(b.fraction)}` }))}
        onPick={(k) => list(c.category(k), r.byCategory.find((b) => b.key === k)!.expenseIds)} />

      <h3>{t('Paid vs share')}</h3>
      <ul className="report-rows">
        {r.people.map((p) => (
          <li key={p.participantId}>
            <button type="button" className="report-row" onClick={() => c.open({ kind: 'person', id: p.participantId })}>
              <span className="report-row-main"><strong>{c.name(p.participantId)}</strong><small>{t('Paid {0}', [c.money(p.paidMinor)])} · {t('Share {0}', [c.money(p.shareMinor)])}</small></span>
              <svg className="report-pair" viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true">
                <rect x={0} y={0} height={9} rx={2} width={Math.max(1, (p.paidMinor / max) * 100)} fill="var(--chart-0)" />
                <rect x={0} y={12} height={9} rx={2} width={Math.max(1, (p.shareMinor / max) * 100)} fill="var(--chart-1)" />
              </svg>
            </button>
          </li>
        ))}
      </ul>

      <h3>{t('Spending by day')}</h3>
      <svg className="report-days" viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">
        {r.byDay.map((b, i) => {
          const h = Math.max(2, (b.minor / dayMax) * 120);
          return <rect key={b.key} x={i * slot + slot * 0.15} y={120 - h} width={slot * 0.7} height={h} rx={1} fill="var(--chart-0)" />;
        })}
      </svg>
      <ValueButtons rows={r.byDay.map((b) => ({ key: b.key, label: b.key, value: c.money(b.minor) }))}
        onPick={(k) => list(k, r.byDay.find((b) => b.key === k)!.expenseIds)} />
    </>
  );
}

function Expenses({ c }: { c: Ctx }) {
  const [cat, setCat] = useState<string | null>(null);
  const shown = c.r.expenses.filter((e) => cat === null || e.categoryId === cat);
  return (
    <>
      <div className="report-views" role="group" aria-label={t('Category')}>
        <button type="button" className="help-chip" aria-pressed={cat === null} onClick={() => setCat(null)}>{t('All')}</button>
        {c.r.byCategory.map((b) => <button key={b.key} type="button" className="help-chip" aria-pressed={cat === b.key} onClick={() => setCat(b.key)}>{c.category(b.key)}</button>)}
      </div>
      <ExpenseRows c={c} rows={shown} />
    </>
  );
}

function ListDetail({ c, title, ids }: { c: Ctx; title: string; ids: readonly string[] }) {
  const rows = c.r.expenses.filter((e) => ids.includes(e.expenseId));
  return <><h3>{title}</h3><ExpenseRows c={c} rows={rows} /><p className="report-total-line"><strong>{t('Total')}</strong><strong>{c.money(rows.reduce((n, s) => n + s.amountMinor, 0))}</strong></p></>;
}

const Line = ({ label, amount }: { label: string; amount: string }) => <p className="report-total-line"><span>{label}</span><strong>{amount}</strong></p>;

function ExpenseDetail({ c, s }: { c: Ctx; s: ReportSplit }) {
  return (
    <>
      <h3>{desc(s)}</h3>
      <p>{s.date} · {c.category(s.categoryId)}</p>
      <Line label={t('Total')} amount={c.money(s.amountMinor)} />
      <h4>{t('Paid')}</h4>
      {s.payers.map((p) => <Line key={p.participantId} label={c.name(p.participantId)} amount={c.money(p.minor)} />)}
      <h4>{t('Split')}</h4>
      {s.shares.map((p) => <Line key={p.participantId} label={c.name(p.participantId)} amount={c.money(p.minor)} />)}
      {s.notCharged.length > 0 && <p>{t('Not charged: {0}', [names(c, s.notCharged)])}</p>}
    </>
  );
}

function PersonDetail({ c, p }: { c: Ctx; p: ReportPerson }) {
  return (
    <>
      <h3>{c.name(p.participantId)}</h3>
      <h4>{t('How it adds up')}</h4>
      <Line label={t('Share')} amount={c.money(p.shareMinor)} />
      <Line label={t('Paid')} amount={c.money(p.paidMinor)} />
      {p.paymentsSentMinor > 0 && <Line label={t('Already paid back')} amount={c.money(p.paymentsSentMinor)} />}
      {p.paymentsReceivedMinor > 0 && <Line label={t('Already received')} amount={c.money(p.paymentsReceivedMinor)} />}
      <p className="report-total-line"><span /><Final c={c} p={p} /></p>
      <h4>{t('Expenses {0} paid', [c.name(p.participantId)])}</h4>
      <PaidList c={c} p={p} />
      <h4>{t('Their share of each expense')}</h4>
      <ExpenseRows c={c} rows={p.shares.map((x) => ({ ...c.r.expenses.find((e) => e.expenseId === x.expenseId)!, amountMinor: x.minor }))} />
    </>
  );
}
