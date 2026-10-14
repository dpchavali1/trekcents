import { MAX_INTERVALS, isMonthEnd, monthEndOf, dueOccurrences, isOccurrence, isRule, nextAfter, occurrenceAt, occurrenceExpenseId, MAX_DUE } from '../../src/domain/recurrence';

const monthly = { frequency: 'MONTHLY', interval: 1, startDate: '2026-01-31' } as const;

describe('occurrenceAt', () => {
  it('keeps the start day each month and uses the last day of shorter months', () => {
    expect([0, 1, 2, 3].map((n) => occurrenceAt(monthly, n))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
  it('counts weeks and years, every N', () => {
    expect(occurrenceAt({ frequency: 'WEEKLY', interval: 2, startDate: '2026-12-28' }, 1)).toBe('2027-01-11');
    expect(occurrenceAt({ frequency: 'YEARLY', interval: 1, startDate: '2028-02-29' }, 1)).toBe('2029-02-28');
    expect(occurrenceAt({ frequency: 'YEARLY', interval: 1, startDate: '2028-02-29' }, 4)).toBe('2032-02-29');
    expect(occurrenceAt({ frequency: 'MONTHLY', interval: 3, startDate: '2026-11-15' }, 1)).toBe('2027-02-15');
  });
});

describe('nextAfter and isOccurrence', () => {
  it('finds the first occurrence strictly after a date', () => {
    expect(nextAfter(monthly, '2026-02-27')).toBe('2026-02-28');
    expect(nextAfter(monthly, '2026-02-28')).toBe('2026-03-31');
    expect(nextAfter(monthly, '2025-06-01')).toBe('2026-01-31');
    expect(nextAfter({ frequency: 'WEEKLY', interval: 1, startDate: '2026-10-05' }, '2026-10-13')).toBe('2026-10-19');
  });
  it('returns null past the end date', () => {
    expect(nextAfter({ ...monthly, endDate: '2026-03-30' }, '2026-02-28')).toBeNull();
    expect(nextAfter({ ...monthly, endDate: '2026-03-31' }, '2026-02-28')).toBe('2026-03-31');
  });
  it('tells whether a date is on the schedule', () => {
    expect(isOccurrence(monthly, '2026-02-28')).toBe(true);
    expect(isOccurrence(monthly, '2026-03-28')).toBe(false);
    expect(isOccurrence(monthly, '2025-12-31')).toBe(false);
  });
});

describe('dueOccurrences', () => {
  it('lists occurrences after the skipped-through date up to today, at most MAX_DUE', () => {
    expect(dueOccurrences(monthly, null, '2026-03-30')).toEqual(['2026-01-31', '2026-02-28']);
    expect(dueOccurrences(monthly, '2026-01-31', '2026-04-29')).toEqual(['2026-02-28', '2026-03-31']);
    expect(dueOccurrences(monthly, null, '2026-01-30')).toEqual([]);
    expect(dueOccurrences({ frequency: 'WEEKLY', interval: 1, startDate: '2020-01-01' }, null, '2026-01-01')).toHaveLength(MAX_DUE);
  });
  it('leaves out occurrences already added, still counting up to MAX_DUE', () => {
    const weekly = { frequency: 'WEEKLY', interval: 1, startDate: '2026-01-05' } as const;
    expect(dueOccurrences(weekly, null, '2026-01-26', (d) => d !== '2026-01-19')).toEqual(['2026-01-19']);
    const due = dueOccurrences(weekly, null, '2027-01-01', (d) => d < '2026-06-01');
    expect(due[0]).toBe('2026-06-01');
    expect(due).toHaveLength(MAX_DUE);
  });
  it('stops at the end date', () => {
    expect(dueOccurrences({ ...monthly, endDate: '2026-03-01' }, null, '2026-06-01')).toEqual(['2026-01-31', '2026-02-28']);
  });
});

describe('rules and ids', () => {
  it('accepts only well-formed rules', () => {
    expect(isRule(monthly)).toBe(true);
    expect(isRule({ ...monthly, interval: 0 })).toBe(false);
    expect(isRule({ ...monthly, interval: 1.5 })).toBe(false);
    expect(isRule({ ...monthly, interval: 25 })).toBe(false);
    expect(isRule({ ...monthly, frequency: 'HOURLY' })).toBe(false);
    expect(isRule({ ...monthly, startDate: '2026-02-30' })).toBe(false);
    expect(isRule({ ...monthly, endDate: '2026-01-30' })).toBe(false);
  });
  it('gives each occurrence one expense id, so two people adding it cannot make two', () => {
    const t = '0b8f9a52-6f0e-4c1e-9d47-1c2f3a4b5c6d';
    expect(occurrenceExpenseId(t, '2026-02-28')).toBe(`${t}-20260228`);
    expect(occurrenceExpenseId(t, '2026-02-28').length).toBeLessThanOrEqual(64);
  });
});

describe('custom intervals and last day of month (spec 8.2 later items)', () => {
  const eom = { frequency: 'MONTHLY_LAST_DAY', interval: 1, startDate: '2026-01-31' } as const;
  it('last-day rules land on each month end, leap years included, and never drift', () => {
    expect([0, 1, 2, 3, 12].map((n) => occurrenceAt(eom, n))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2027-01-31']);
    expect(occurrenceAt({ ...eom, startDate: '2027-12-31' }, 2)).toBe('2028-02-29');
    expect(occurrenceAt({ ...eom, interval: 3, startDate: '2026-11-30' }, 1)).toBe('2027-02-28');
  });
  it('a plain monthly rule on the 30th is not the same as the last day', () => {
    expect(occurrenceAt({ frequency: 'MONTHLY', interval: 1, startDate: '2026-01-30' }, 3)).toBe('2026-04-30');
    expect(occurrenceAt({ frequency: 'MONTHLY', interval: 1, startDate: '2026-01-30' }, 1)).toBe('2026-02-28');
    expect(occurrenceAt({ frequency: 'MONTHLY', interval: 1, startDate: '2026-01-30' }, 2)).toBe('2026-03-30');
  });
  it('last-day rules need a month-end start', () => {
    expect(isRule(eom)).toBe(true);
    expect(isRule({ ...eom, startDate: '2026-01-30' })).toBe(false);
    expect(isMonthEnd('2028-02-29') && !isMonthEnd('2028-02-28')).toBe(true);
    expect(monthEndOf('2026-02-10')).toBe('2026-02-28');
  });
  it('steps through nextAfter, isOccurrence and dueOccurrences', () => {
    expect(nextAfter(eom, '2026-02-10')).toBe('2026-02-28');
    expect(nextAfter(eom, '2026-02-28')).toBe('2026-03-31');
    expect(isOccurrence(eom, '2026-04-30')).toBe(true);
    expect(isOccurrence(eom, '2026-04-29')).toBe(false);
    expect(dueOccurrences(eom, null, '2026-04-15')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
  it('every N days counts from the start across month and year ends', () => {
    const d = { frequency: 'DAILY', interval: 10, startDate: '2026-12-25' } as const;
    expect([0, 1, 2, 3].map((n) => occurrenceAt(d, n))).toEqual(['2026-12-25', '2027-01-04', '2027-01-14', '2027-01-24']);
    expect(nextAfter(d, '2027-01-04')).toBe('2027-01-14');
    expect(nextAfter(d, '2027-01-05')).toBe('2027-01-14');
    expect(isOccurrence(d, '2027-01-24')).toBe(true);
    expect(isOccurrence(d, '2027-01-23')).toBe(false);
    expect(nextAfter({ ...d, interval: 1 }, '2026-12-31')).toBe('2027-01-01');
  });
  it('every N weeks and months keep their anchor; limits per frequency', () => {
    expect(occurrenceAt({ frequency: 'WEEKLY', interval: 3, startDate: '2026-10-14' }, 2)).toBe('2026-11-25');
    expect(nextAfter({ frequency: 'MONTHLY', interval: 5, startDate: '2026-10-31' }, '2026-10-31')).toBe('2027-03-31');
    expect(isRule({ frequency: 'DAILY', interval: 365, startDate: '2026-01-01' })).toBe(true);
    expect(isRule({ frequency: 'DAILY', interval: 366, startDate: '2026-01-01' })).toBe(false);
    expect(isRule({ frequency: 'WEEKLY', interval: MAX_INTERVALS.WEEKLY + 1, startDate: '2026-01-01' })).toBe(false);
    expect(isRule({ frequency: 'HOURLY', interval: 1, startDate: '2026-01-01' })).toBe(false);
  });
});
