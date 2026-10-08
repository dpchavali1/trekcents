// Display helpers. English (en-IN) until T11 adds hi/te resources.
import { compareDates, type LocalDate } from '../domain/dates';

const utc = (d: LocalDate) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
};

const iso = (dt: Date) => dt.toISOString().slice(0, 10);

export function shiftDate(d: LocalDate, days: number): LocalDate {
  const dt = utc(d);
  dt.setUTCDate(dt.getUTCDate() + days);
  return iso(dt);
}

// "Today", "Yesterday", otherwise "8 Oct 2026".
export function dayLabel(d: LocalDate, today: LocalDate): string {
  if (d === today) return 'Today';
  if (d === shiftDate(today, -1)) return 'Yesterday';
  return dateLabel(d);
}

// "4 Oct 2026".
export function dateLabel(d: LocalDate): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(utc(d));
}

export function isAfter(a: LocalDate, b: LocalDate) {
  return compareDates(a, b) > 0;
}

export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
