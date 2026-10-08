import { catOf } from './categories';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const pad = (n) => (n < 10 ? '0' + n : '' + n);
export function todayStr(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}
export function parseDay(s) {
  const p = String(s).split('-');
  return new Date(+p[0], (+p[1] || 1) - 1, +p[2] || 1);
}
export function shiftDay(s, n) {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return todayStr(d);
}
export function dayLabel(s, long) {
  const d = parseDay(s);
  return (long ? DAYS[d.getDay()] + ' ' : '') + d.getDate() + ' ' + MONTHS[d.getMonth()];
}

// Keep money in integer hundredths while doing arithmetic. The UI supports
// cents/paise for every currency, including INR.
const toMinor = (value) => Math.round(Number(value) * 100);
const fromMinor = (value) => value / 100;

function group(n, indian) {
  const minor = Math.abs(toMinor(n));
  const whole = String(Math.floor(minor / 100));
  const grouped = !indian || whole.length <= 3
    ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + whole.slice(-3);
  const cents = minor % 100;
  return grouped + (cents ? '.' + String(cents).padStart(2, '0') : '');
}
// Rupee amounts use lakh grouping (12,34,567); other currencies use thousands.
export function money(n, cur) {
  return (toMinor(n) < 0 ? '-' : '') + cur + group(n, cur === '₹');
}
export function fmtNum(n, cur) {
  return (toMinor(n) < 0 ? '-' : '') + group(n, cur === '₹');
}
export function parseAmt(v) {
  const s = String(v).trim().replace(/^[₹$€£]\s*/, '');
  // Avoid treating negative amounts or malformed input as positive expenses.
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d{1,2})?$/.test(s) || !/\d/.test(s)) return 0;
  const amount = Number(s.replace(/,/g, ''));
  return Number.isFinite(amount) && amount > 0 ? fromMinor(toMinor(amount)) : 0;
}

export function derive(items, members) {
  const list = items.filter((e) => e && Number.isFinite(+e.amount) && +e.amount > 0);
  const paidMinor = {}, catMinor = {}, dayMinor = {};
  let totalMinor = 0;
  members.forEach((m) => { paidMinor[m] = 0; });
  list.forEach((e) => {
    const a = toMinor(e.amount);
    totalMinor += a;
    if (paidMinor[e.payer] !== undefined) paidMinor[e.payer] += a;
    const c = catOf(e.cat).id;
    catMinor[c] = (catMinor[c] || 0) + a;
    if (e.date) {
      const o = dayMinor[e.date] || (dayMinor[e.date] = { sum: 0, n: 0 });
      o.sum += a;
      o.n++;
    }
  });
  const paid = {}, byCat = {}, byDay = {};
  for (const p of members) paid[p] = fromMinor(paidMinor[p]);
  for (const c of Object.keys(catMinor)) byCat[c] = fromMinor(catMinor[c]);
  for (const d of Object.keys(dayMinor)) byDay[d] = { sum: fromMinor(dayMinor[d].sum), n: dayMinor[d].n };
  const total = fromMinor(totalMinor);
  return { list, total, share: total / Math.max(members.length, 1), paid, byCat, byDay };
}

// Split any indivisible remaining cent deterministically in the group member
// order. This ensures all balances and transfers add up exactly.
export function balances(paid, share, members) {
  const n = members.length;
  if (!n) return {};
  const totalMinor = Math.round(share * n * 100);
  const base = Math.floor(totalMinor / n);
  const remainder = totalMinor - base * n;
  const out = {};
  members.forEach((p, i) => {
    out[p] = toMinor(paid[p] || 0) - base - (i < remainder ? 1 : 0);
  });
  return out;
}

export function transfers(paid, share, members) {
  const balance = balances(paid, share, members);
  const cr = [], db = [];
  members.forEach((p) => {
    const net = balance[p];
    if (net > 0) cr.push({ p, v: net });
    else if (net < 0) db.push({ p, v: -net });
  });
  cr.sort((a, b) => b.v - a.v);
  db.sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0, j = 0;
  while (i < cr.length && j < db.length) {
    const minor = Math.min(cr[i].v, db[j].v);
    out.push({ from: db[j].p, to: cr[i].p, v: fromMinor(minor) });
    cr[i].v -= minor;
    db[j].v -= minor;
    if (cr[i].v === 0) i++;
    if (db[j].v === 0) j++;
  }
  return out;
}

export function dayList(byDay) {
  const keys = Object.keys(byDay).sort();
  if (!keys.length) return [];
  const out = [];
  const end = parseDay(keys[keys.length - 1]);
  const d = parseDay(keys[0]);
  let guard = 0;
  while (d <= end && guard++ < 400) {
    const k = todayStr(d);
    const o = byDay[k];
    out.push({ k, sum: o ? o.sum : 0, n: o ? o.n : 0 });
    d.setDate(d.getDate() + 1);
  }
  return out.length > 45 ? out.slice(out.length - 45) : out;
}

export function summaryText(group, D) {
  const cur = group.currency;
  const t = transfers(D.paid, D.share, group.members);
  const lines = [group.name, 'Total ' + money(D.total, cur) + ', average share ' + money(D.share, cur)];
  group.members.forEach((p) => lines.push(p + ' paid ' + money(D.paid[p] || 0, cur)));
  lines.push(t.length ? 'Settle up:' : 'Everyone is settled.');
  t.forEach((x) => lines.push(x.from + ' pays ' + x.to + ' ' + money(x.v, cur)));
  return lines.join('\n');
}
