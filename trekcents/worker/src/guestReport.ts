// Guest page body (docs/GROUP_REPORT_PLAN.md step 4): the group report, server-rendered from the same model as the
// phone and web (src/domain/report.ts). No JavaScript: the CSP stays default-src 'none'. Sections are anchors,
// person/expense/chart-row details are <details> elements, and the category filter is radio inputs + generated CSS.
// Every chart is followed by rows that carry its values in words (master spec §12). All text goes through esc().
import { BUILT_IN_CATEGORIES } from '../../src/domain/categories';
import { formatMoney } from '../../src/domain/money';
import { buildGroupReport, type ReportExpense, type ReportPerson, type ReportSplit } from '../../src/domain/report';
import type { GroupRow, ParticipantRow } from './docs';
import { participantDoc } from './docs';
import { BRAND_CSS, BRAND_HEADER, FAVICON_LINK } from './brandPage';
import { guestTr, type GuestLanguage } from './guestStrings';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const PALETTE = 7;

// `lang` is the viewer's language (guestLanguage, from Accept-Language). Names, descriptions and custom categories
// are shown as typed; amounts keep the app's money format.
export function renderGuestPage(
  group: GroupRow,
  participants: ParticipantRow[],
  expenses: ReportExpense[],
  categoryLabels: ReadonlyMap<string, string>,
  asOf: number,
  lang: GuestLanguage = 'en',
): string {
  const t = guestTr(lang);
  const pct = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 0 });
  const plural = (n: number, one: string, many: string) => t(n === 1 ? one : many, [n]);
  const r = buildGroupReport(expenses, participants.map(participantDoc), group.start_date);
  const rows = new Map(participants.map((p) => [p.participant_id, p]));
  const name = (id: string) => {
    const p = rows.get(id);
    return p ? (p.left_date != null ? t('{0} (left)', [esc(p.display_name)]) : esc(p.display_name)) : '?';
  };
  const names = (ids: readonly string[]) => ids.map(name).join(', ');
  const money = (minor: number) => esc(formatMoney(minor, group.currency_code));
  const builtIn = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, t(c.label)]));
  const category = (id: string) => esc(categoryLabels.get(id) ?? builtIn.get(id) ?? id);
  const exIdx = new Map(r.expenses.map((e, i) => [e.expenseId, i]));
  const pIdx = new Map(r.people.map((p, i) => [p.participantId, i]));
  const catIdx = new Map(r.byCategory.map((b, i) => [b.key, i]));
  const split = (id: string) => r.expenses[exIdx.get(id)!]!;
  const desc = (s: ReportSplit) => (s.description ? esc(s.description) : t('No description'));
  const when = new Date(asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

  // A statement, not an action: the page can't pay anyone, so a debtor "owes" rather than being told to "pay".
  const final = (p: ReportPerson) =>
    `<b class="${p.final === 'pay' ? 'bad' : p.final === 'get' ? 'good' : ''}">${p.final === 'pay' ? t('Owes {0}', [money(-p.balanceMinor)]) : p.final === 'get' ? t('Gets back {0}', [money(p.balanceMinor)]) : t('Settled')}</b>`;
  const personLink = (id: string) => `<a href="#p-${pIdx.get(id)}">${name(id)}</a>`;
  const paidBy = (s: ReportSplit) => t('Paid by {0}', [names(s.payers.map((p) => p.participantId))]);
  const sharedBy = (s: ReportSplit) =>
    s.unequal
      ? t('Shared by {0}', [s.shares.map((x) => `${name(x.participantId)} ${money(x.minor)}`).join(', ')])
      : `${t('Shared by {0}', [names(s.shares.map((x) => x.participantId))])} · ${t('{0} each', [money(s.shares[0]?.minor ?? 0)])}`;
  const line = (label: string, amount: string) => `<li><span>${label}</span><b>${amount}</b></li>`;
  // Repayments sent and received, shown wherever paid and share are so each line adds up to the balance.
  const paymentParts = (p: ReportPerson) => [
    ...(p.paymentsSentMinor ? [t('Payments sent {0}', [money(p.paymentsSentMinor)])] : []),
    ...(p.paymentsReceivedMinor ? [t('Payments received {0}', [money(p.paymentsReceivedMinor)])] : []),
  ];
  const hasPayments = r.payments.length > 0;
  // A link row to an expense's detail (in the Expenses section), with an optional amount override (a person's part).
  const exRow = (s: ReportSplit, minor = s.amountMinor) =>
    `<li><span><a href="#e-${exIdx.get(s.expenseId)}">${desc(s)}</a><small>${esc(s.date)} · ${paidBy(s)}${s.special ? ` <span class="chip">${plural(s.shares.length, '{0} person', '{0} people')}</span>` : ''}</small></span><b>${money(minor)}</b></li>`;
  const exList = (items: { s: ReportSplit; minor?: number }[], total?: number) =>
    `<ul>${items.map((x) => exRow(x.s, x.minor)).join('')}${total != null ? line(`<strong>${t('Total')}</strong>`, money(total)) : ''}</ul>`;
  const bucketList = (ids: readonly string[], minor: number) => exList(ids.map((id) => ({ s: split(id) })), minor);

  const summary = `
<section id="summary" class="card"><h2>${t('Summary')}</h2>
  <div class="tile"><span class="muted">${t('Total spent')}</span><strong class="big">${money(r.totalMinor)}</strong>${r.byCategory.length ? `<small class="muted">${r.byCategory.map((b) => `${category(b.key)} ${pct.format(b.fraction)}`).join(' · ')}</small>` : ''}</div>
  <div class="scroll"><table class="balances">
    <thead><tr><th scope="col">${t('Name')}</th><th scope="col">${t('Paid')}</th><th scope="col">${t('Share')}</th>${hasPayments ? `<th scope="col">${t('Payments')}</th>` : ''}<th scope="col">${t('Balance')}</th></tr></thead>
    <tbody>${r.people.map((p) => `<tr><th scope="row">${personLink(p.participantId)}</th><td data-label="${esc(t('Paid'))}">${money(p.paidMinor)}</td><td data-label="${esc(t('Share'))}">${money(p.shareMinor)}</td>${hasPayments ? `<td class="pay">${paymentParts(p).join('<br>')}</td>` : ''}<td class="bal">${final(p)}</td></tr>`).join('')}</tbody>
  </table></div>
  <h3>${t('Who pays whom')}</h3>
  ${r.transfers.length ? `<ul>${r.transfers.map((x) => `<li><span>${t('{0} pays {1}', [name(x.fromParticipantId), name(x.toParticipantId)])}</span><b>${money(x.amountMinor)}</b></li>`).join('')}</ul>` : `<p>${t('Everyone is even. Nobody needs to pay anyone.')}</p>`}
  ${r.expenseCount ? `<h3>${t('Good to know')}</h3>
  ${r.callouts.length ? `<ul>${r.callouts.map((s) => `<li class="callout"><span><a href="#e-${exIdx.get(s.expenseId)}">${desc(s)}</a><small>${paidBy(s)}</small><small>${sharedBy(s)}</small>${s.notCharged.length ? `<small class="bad">${t('Not charged: {0}', [names(s.notCharged)])}</small>` : ''}</span><b>${money(s.amountMinor)}</b></li>`).join('')}</ul>` : ''}
  ${r.callouts.length && r.equalCount ? `<p>${t('Everything else ({0}) was split equally among everyone.', [plural(r.equalCount, '{0} expense', '{0} expenses')])}</p>` : ''}
  ${r.callouts.length ? '' : `<p>${t('Every expense was split equally among everyone.')}</p>`}
  ${r.highestSpender ? `<p>${t('{0} paid the most: {1} ({2} of the total)', [name(r.highestSpender.participantId), money(r.highestSpender.paidMinor), pct.format(r.highestSpender.fraction)])}</p>` : ''}
  ${r.nonPayers.length ? `<p>${t('Paid nothing: {0}', [names(r.nonPayers)])}</p>` : ''}` : ''}
</section>`;

  // Recorded repayments: without them a person's paid, share and balance wouldn't add up for whoever reads the link.
  const paymentsSection = hasPayments ? `
<section id="payments" class="card"><h2>${t('Payments')}</h2>
  <p>${t('Payments between members. They are already counted in each balance.')}</p>
  <ul>${r.payments.map((x) => `<li><span>${t('{0} paid {1}', [personLink(x.fromParticipantId), personLink(x.toParticipantId)])}<small>${esc(x.date)}</small></span><b>${money(x.amountMinor)}</b></li>`).join('')}</ul>
</section>` : '';

  const byPaid = [...r.people].sort((a, b) => b.paidMinor - a.paidMinor);
  const people = `
<section id="people" class="card"><h2>${t('By person')}</h2>
  ${byPaid.map((p) => `<details id="p-${pIdx.get(p.participantId)}"><summary><span>${name(p.participantId)}</span><span class="muted">${t('paid {0}', [money(p.paidMinor)])}</span>${final(p)}</summary>
    <h4>${t('How it adds up')}</h4>
    <ul>${line(t('Share'), money(p.shareMinor))}${line(t('Paid'), money(p.paidMinor))}${p.paymentsSentMinor ? line(t('Already paid back'), money(p.paymentsSentMinor)) : ''}${p.paymentsReceivedMinor ? line(t('Already received'), money(p.paymentsReceivedMinor)) : ''}<li><span></span>${final(p)}</li></ul>
    <h4>${t('Expenses {0} paid', [name(p.participantId)])}</h4>
    ${p.paid.length ? exList(p.paid.map((x) => ({ s: split(x.expenseId), minor: x.minor })), p.paidMinor) : `<p>${t('Paid nothing.')}</p>`}
    <h4>${t('Their share of each expense')}</h4>
    ${p.shares.length ? exList(p.shares.map((x) => ({ s: split(x.expenseId), minor: x.minor }))) : `<p>${t('No shares.')}</p>`}
  </details>`).join('')}
</section>`;

  const size = 160, stroke = 28, rad = (size - stroke) / 2, circ = 2 * Math.PI * rad;
  let offset = 0;
  const doughnut = `<svg class="doughnut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle class="track" cx="${size / 2}" cy="${size / 2}" r="${rad}" fill="none" stroke-width="${stroke}"/>${r.totalMinor > 0 ? r.byCategory.map((b, i) => {
    const len = (b.minor / r.totalMinor) * circ;
    const el = `<circle class="s${i % PALETTE}" cx="${size / 2}" cy="${size / 2}" r="${rad}" fill="none" stroke-width="${stroke}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
    offset += len;
    return el;
  }).join('') : ''}</svg>`;
  const max = Math.max(1, ...r.people.flatMap((p) => [p.paidMinor, p.shareMinor]));
  const dayMax = Math.max(1, ...r.byDay.map((b) => b.minor));
  const slot = 100 / Math.max(1, r.byDay.length);
  const w = (n: number) => Math.max(1, n * 100).toFixed(2);
  const charts = `
<section id="charts" class="card"><h2>${t('Charts')}</h2>
  ${r.expenseCount ? `<h3>${t('Where it went')}</h3>
  ${doughnut}
  ${r.byCategory.map((b, i) => `<details class="row"><summary><span><i class="sw w${i % PALETTE}"></i>${category(b.key)}</span><b>${money(b.minor)} · ${pct.format(b.fraction)}</b></summary>${bucketList(b.expenseIds, b.minor)}</details>`).join('')}
  <h3>${t('Paid vs share')}</h3>
  <p class="muted"><i class="sw w0"></i>${t('Paid')} <i class="sw w1"></i>${t('Share')}</p>
  <ul>${r.people.map((p) => `<li class="pair"><span><a href="#p-${pIdx.get(p.participantId)}">${name(p.participantId)}</a><small>${t('Paid')} ${money(p.paidMinor)} · ${t('Share')} ${money(p.shareMinor)}</small></span><svg viewBox="0 0 100 22" preserveAspectRatio="none" aria-hidden="true"><rect class="f0" x="0" y="0" height="9" rx="2" width="${w(p.paidMinor / max)}"/><rect class="f1" x="0" y="12" height="9" rx="2" width="${w(p.shareMinor / max)}"/></svg></li>`).join('')}</ul>
  <h3>${t('Spending by day')}</h3>
  <svg class="days" viewBox="0 0 100 120" preserveAspectRatio="none" aria-hidden="true">${r.byDay.map((b, i) => {
    const h = Math.max(2, (b.minor / dayMax) * 120);
    return `<rect class="f0" x="${(i * slot + slot * 0.15).toFixed(2)}" y="${(120 - h).toFixed(2)}" width="${(slot * 0.7).toFixed(2)}" height="${h.toFixed(2)}" rx="1"/>`;
  }).join('')}</svg>
  ${r.byDay.map((b) => `<details class="row"><summary><span>${esc(b.key)}</span><b>${money(b.minor)}</b></summary>${bucketList(b.expenseIds, b.minor)}</details>`).join('')}` : `<p>${t('No expenses yet.')}</p>`}
</section>`;

  const expensesSection = `
<section id="expenses" class="card"><h2>${t('Expenses')}</h2>
  ${r.expenseCount ? `<div class="filter">
    <input type="radio" name="cat" id="f-all" checked><label for="f-all">${t('All')}</label>
    ${r.byCategory.map((b, i) => `<input type="radio" name="cat" id="f-${i}"><label for="f-${i}">${category(b.key)}</label>`).join('')}
    <ul class="ex">${r.expenses.map((s, i) => `<li class="k${catIdx.get(s.categoryId)}"><details id="e-${i}"><summary><span><strong>${desc(s)}</strong><small>${esc(s.date)} · ${paidBy(s)}${s.special ? ` <span class="chip">${plural(s.shares.length, '{0} person', '{0} people')}</span>` : ''}</small></span><b>${money(s.amountMinor)}</b></summary>
      <p class="muted">${category(s.categoryId)}</p>
      <h4>${t('Paid')}</h4><ul>${s.payers.map((p) => line(personLink(p.participantId), money(p.minor))).join('')}</ul>
      <h4>${t('Split')}</h4><ul>${s.shares.map((p) => line(personLink(p.participantId), money(p.minor))).join('')}</ul>
      ${s.notCharged.length ? `<p class="bad">${t('Not charged: {0}', [names(s.notCharged)])}</p>` : ''}
    </details></li>`).join('')}</ul>
  </div>` : `<p>${t('No expenses yet.')}</p>`}
</section>`;

  // One rule per category: when its radio is checked, hide the other categories' rows (a linked row stays visible).
  const filterCss = r.byCategory.map((_, i) => `#f-${i}:checked ~ .ex > li:not(.k${i})`).join(',\n  ');

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(group.name)} · ${t('Group report')} · MoniSplit</title>
${FAVICON_LINK}
<style>
  ${BRAND_CSS}
  :root { --link: var(--accent); --track: var(--tile); }
  .brand { padding: 0 0 4px; }
  html { scroll-behavior: smooth; scroll-padding-top: 64px; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
  main { max-width: 40rem; margin: 0 auto; padding: 24px 16px 40px; display: grid; gap: 16px; }
  nav { position: sticky; top: 0; z-index: 1; display: flex; gap: 8px; overflow-x: auto; padding: 10px 16px; background: var(--bg); border-bottom: 1px solid var(--line); }
  nav a, .filter label { flex: none; padding: 4px 12px; border: 1px solid var(--line); border-radius: 999px; color: var(--fg); text-decoration: none; font-size: 0.9rem; background: var(--card); cursor: pointer; }
  a { color: var(--link); }
  .card { background: var(--card); border-radius: 16px; padding: 20px; min-width: 0; }
  h1 { font-size: 1.4rem; margin: 0; } h2 { font-size: 1.15rem; margin: 0 0 12px; } h3 { font-size: 1rem; margin: 20px 0 6px; } h4 { font-size: 0.9rem; margin: 14px 0 4px; }
  p, .muted { color: var(--muted); margin: 0; font-size: 0.9rem; } p + p { margin-top: 6px; }
  small { display: block; color: var(--muted); font-size: 0.8rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  li, summary { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
  li > span, summary > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  ul > li:last-child { border-bottom: 0; }
  b { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .good { color: var(--good); } .bad { color: var(--bad); }
  .tile { display: grid; gap: 4px; padding: 16px; border-radius: 12px; background: var(--track); margin-bottom: 12px; }
  .big { font-size: 1.6rem; font-variant-numeric: tabular-nums; }
  .scroll { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 8px 4px; border-bottom: 1px solid var(--line); vertical-align: top; }
  /* Amounts have no spaces, so they never split; "Owes ₹x" may wrap onto two lines. The name column keeps room for a
     word: overflow-wrap: anywhere let a narrow phone squeeze it to one letter per line (portrait report, 11-28). */
  th:first-child { text-align: left; min-width: 5.5rem; overflow-wrap: break-word; } thead th { color: var(--muted); font-weight: 600; white-space: nowrap; }
  .pay:empty::before { content: "–"; }
  /* Phone portrait: four money columns don't fit, so each person becomes a two-line row: name + balance, then
     "Paid · Share" (and payments) underneath. */
  @media (max-width: 30rem) {
    .card { padding: 16px 14px; }
    .balances thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    .balances, .balances tbody { display: block; }
    .balances tr { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--line); }
    .balances tr::before { content: ""; flex-basis: 100%; order: 2; }
    .balances th, .balances td { border-bottom: 0; padding: 0; }
    .balances th[scope=row] { flex: 1 1 0; min-width: 0; }
    .balances .bal { order: 1; }
    .balances td[data-label], .balances .pay { order: 3; text-align: left; color: var(--muted); font-size: 0.8rem; }
    .balances td[data-label] + td[data-label] { margin-left: -6px; }
    .balances td[data-label]::before { content: attr(data-label) " "; }
    .balances td[data-label] + td[data-label]::before { content: "· " attr(data-label) " "; }
    .balances .pay { flex-basis: 100%; }
    .balances .pay:empty { display: none; }
  }
  .chip { display: inline-block; padding: 0 8px; border: 1px solid var(--line); border-radius: 999px; font-size: 0.75rem; color: var(--fg); }
  .callout small.bad { color: var(--bad); }
  details { border-bottom: 1px solid var(--line); } details > summary { border-bottom: 0; cursor: pointer; list-style: none; }
  details > summary::-webkit-details-marker { display: none; }
  details > summary > span:first-child::before { content: "▸ "; color: var(--muted); } details[open] > summary > span:first-child::before { content: "▾ "; }
  details[open] { padding-bottom: 10px; } details > :not(summary) { margin-left: 14px; }
  details:target, li:target { outline: 2px solid var(--link); outline-offset: 2px; border-radius: 6px; }
  #people summary .muted { margin-left: auto; }
  .doughnut { display: block; margin: 8px auto; } .track { stroke: var(--track); }
  .sw { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: baseline; }
  ${Array.from({ length: PALETTE }, (_, i) => `.s${i} { stroke: var(--c${i}); } .w${i} { background: var(--c${i}); }`).join(' ')}
  .f0 { fill: var(--c0); } .f1 { fill: var(--c1); }
  .pair svg { flex: 0 0 40%; height: 22px; align-self: center; }
  .days { display: block; width: 100%; height: 120px; margin: 4px 0 8px; }
  .filter { display: flex; flex-wrap: wrap; gap: 8px; }
  .filter input { position: absolute; opacity: 0; width: 1px; height: 1px; }
  .filter input:checked + label { background: var(--fg); color: var(--bg); border-color: var(--fg); }
  .filter input:focus-visible + label { outline: 2px solid var(--link); outline-offset: 2px; }
  .ex { flex-basis: 100%; } .ex > li { display: block; padding: 0; border-bottom: 0; }
  ${filterCss ? `${filterCss} { display: none; }` : ''}
  .ex > li:has(:target) { display: block !important; }
</style>
</head>
<body>
<nav aria-label="${t('Report sections')}"><a href="#summary">${t('Summary')}</a>${hasPayments ? `<a href="#payments">${t('Payments')}</a>` : ''}<a href="#people">${t('By person')}</a><a href="#charts">${t('Charts')}</a><a href="#expenses">${t('Expenses')}</a></nav>
<main>
  ${BRAND_HEADER}
  <div><h1>${esc(group.name)}</h1><p>${t('Shared group report · updated {0}', [esc(when)])}</p></div>
  ${summary}
  ${paymentsSection}
  ${people}
  ${charts}
  ${expensesSection}
  <p class="muted">${t("A read-only view shared by a group member. It is a snapshot of the group's shared expenses and cannot change anything. MoniSplit never moves money.")}</p>
</main>
</body>
</html>`;
}
