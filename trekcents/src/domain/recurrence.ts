// Recurring expenses (roadmap G, spec 8): when a template's occurrences fall, as pure date arithmetic on group-local
// "YYYY-MM-DD" dates. Occurrence n is always counted from the start date, so a monthly rule on the 31st lands on the
// last day of shorter months and returns to the 31st afterwards. Each occurrence has one deterministic expense id, so
// two members adding the same occurrence get CONFLICT instead of a duplicate (decision 4).
import { compareDates, isLocalDate, type LocalDate } from './dates';

// DAILY and MONTHLY_LAST_DAY are the later additions of spec 8.2 (custom interval, last day of month). They are separate
// frequency values, not extra fields, so a client that does not know them fails closed (isRule is false and it offers
// nothing) rather than reading the rule as a plain monthly one. A weekly rule falls on the start date's weekday.
export type Frequency = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'MONTHLY_LAST_DAY' | 'YEARLY';
export const FREQUENCIES: readonly Frequency[] = ['DAILY', 'WEEKLY', 'MONTHLY', 'MONTHLY_LAST_DAY', 'YEARLY'];
// The largest "every N" per frequency.
export const MAX_INTERVALS: Record<Frequency, number> = { DAILY: 365, WEEKLY: 52, MONTHLY: 24, MONTHLY_LAST_DAY: 24, YEARLY: 12 };
export const MAX_INTERVAL = 12; // what the phone's stepper offers for weeks / months / years; DAILY allows more
// At most this many missed occurrences are offered at once; older ones can be added by hand.
export const MAX_DUE = 12;

export interface RecurrenceRule {
  frequency: Frequency;
  interval: number; // every N weeks / months / years
  startDate: LocalDate; // the first occurrence
  endDate?: LocalDate | null; // the last day an occurrence may fall on
}

export function isRule(r: { frequency: unknown; interval: unknown; startDate: unknown; endDate?: unknown }): r is RecurrenceRule {
  return (FREQUENCIES as readonly unknown[]).includes(r.frequency)
    && Number.isInteger(r.interval) && (r.interval as number) >= 1 && (r.interval as number) <= MAX_INTERVALS[r.frequency as Frequency]
    && typeof r.startDate === 'string' && isLocalDate(r.startDate)
    && (r.frequency !== 'MONTHLY_LAST_DAY' || isMonthEnd(r.startDate))
    && (r.endDate == null || (typeof r.endDate === 'string' && isLocalDate(r.endDate) && compareDates(r.endDate, r.startDate) >= 0));
}

const parts = (d: LocalDate) => d.split('-').map(Number) as [number, number, number];
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysIn = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();

export function isMonthEnd(date: LocalDate): boolean {
  const [y, m, d] = parts(date);
  return d === daysIn(y, m - 1);
}

// The last day of the month `date` is in.
export function monthEndOf(date: LocalDate): LocalDate {
  const [y, m] = parts(date);
  return iso(Date.UTC(y, m - 1, daysIn(y, m - 1)));
}

export function occurrenceAt(rule: RecurrenceRule, n: number): LocalDate {
  const [y, m, d] = parts(rule.startDate);
  if (rule.frequency === 'DAILY') return iso(Date.UTC(y, m - 1, d + rule.interval * n));
  if (rule.frequency === 'WEEKLY') return iso(Date.UTC(y, m - 1, d + 7 * rule.interval * n));
  const months = (m - 1) + n * rule.interval * (rule.frequency === 'YEARLY' ? 12 : 1);
  const year = y + Math.floor(months / 12);
  const m0 = months % 12;
  return iso(Date.UTC(year, m0, rule.frequency === 'MONTHLY_LAST_DAY' ? daysIn(year, m0) : Math.min(d, daysIn(year, m0))));
}

const ended = (rule: RecurrenceRule, d: LocalDate) => rule.endDate != null && compareDates(d, rule.endDate) > 0;

// The first index whose occurrence is on or after `date` (an estimate, then corrected by stepping).
function indexOnOrAfter(rule: RecurrenceRule, date: LocalDate): number {
  if (compareDates(date, rule.startDate) <= 0) return 0;
  const [y0, m0, d0] = parts(rule.startDate);
  const [y, m, d] = parts(date);
  const dayStep = rule.frequency === 'DAILY' ? 1 : 7;
  let n = rule.frequency === 'WEEKLY' || rule.frequency === 'DAILY'
    ? Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y0, m0 - 1, d0)) / (86400000 * dayStep * rule.interval))
    : Math.floor(((y - y0) * 12 + (m - m0)) / (rule.interval * (rule.frequency === 'YEARLY' ? 12 : 1)));
  n = Math.max(0, n - 1);
  while (compareDates(occurrenceAt(rule, n), date) < 0) n++;
  return n;
}

export function isOccurrence(rule: RecurrenceRule, date: LocalDate): boolean {
  return !ended(rule, date) && occurrenceAt(rule, indexOnOrAfter(rule, date)) === date;
}

// The first occurrence strictly after `date`, or null when the rule has ended.
export function nextAfter(rule: RecurrenceRule, date: LocalDate): LocalDate | null {
  let n = indexOnOrAfter(rule, date);
  if (occurrenceAt(rule, n) === date) n++;
  const next = occurrenceAt(rule, n);
  return ended(rule, next) ? null : next;
}

// Occurrences waiting to be added, oldest first: schedule dates after `doneThrough` (moved only by Skip; null = from the
// start) up to and including `today` in the group's accounting time zone, leaving out those `added` (their expense id
// is already in the group, deleted ones too). Adding an occurrence writes no template, so two members adding the same
// one collide only on its expense id.
export function dueOccurrences(
  rule: RecurrenceRule,
  doneThrough: LocalDate | null,
  today: LocalDate,
  added: (date: LocalDate) => boolean = () => false,
): LocalDate[] {
  const out: LocalDate[] = [];
  let d: LocalDate | null = doneThrough === null ? rule.startDate : nextAfter(rule, doneThrough);
  for (; d !== null && compareDates(d, today) <= 0 && !ended(rule, d) && out.length < MAX_DUE; d = nextAfter(rule, d)) {
    if (!added(d)) out.push(d);
  }
  return out;
}

// A UUID template id gives 36 + 1 + 8 = 45 characters, inside the 64-character id rule.
export const occurrenceExpenseId = (templateId: string, date: LocalDate): string => `${templateId}-${date.replace(/-/g, '')}`;
