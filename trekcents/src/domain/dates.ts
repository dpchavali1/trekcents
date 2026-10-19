// Accounting dates are group-local "YYYY-MM-DD" strings, independent of UTC.
// Equal-length ISO dates compare correctly as plain strings.
export type LocalDate = string;

export function isLocalDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function compareDates(a: LocalDate, b: LocalDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// "Today" in the group's accounting time zone, not the phone's.
export function todayIn(timeZone: string, now: Date = new Date()): LocalDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return get('year') + '-' + get('month') + '-' + get('day');
}

// The calendar day after `d`.
export function nextDay(d: LocalDate): LocalDate {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
}

// For an expense dated before the group started: the group-local day it was entered, else null.
export function addedOnIfLate(
  createdAt: unknown,
  expenseDate: LocalDate,
  accountingStartDate: LocalDate,
  timeZone: string,
): LocalDate | null {
  const ms = Number(createdAt);
  if (!Number.isFinite(ms) || ms <= 0 || compareDates(expenseDate, accountingStartDate) >= 0) return null;
  return todayIn(timeZone, new Date(ms));
}
