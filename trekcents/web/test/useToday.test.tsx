// Review 11-07 (#113): the store keeps the same snapshot on empty polls, so date filters must move with the accounting
// date on their own when a page stays open past midnight in the group's time zone.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToday } from '../src/groups/useToday';
import { filterExpenses, NO_FILTERS } from '../src/groups/dashboard';
import type { ExpenseDoc } from '../../src/domain/schema';

describe('useToday', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('moves to the next date at midnight in the accounting time zone, not the browser’s', () => {
    vi.setSystemTime(new Date('2026-03-31T18:29:00Z')); // 23:59 in Kolkata, still the afternoon in UTC
    const { result } = renderHook(() => useToday('Asia/Kolkata'));
    expect(result.current).toBe('2026-03-31');
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(result.current).toBe('2026-04-01');
    // And again the following night, from the rescheduled timer.
    act(() => { vi.advanceTimersByTime(24 * 3_600_000); });
    expect(result.current).toBe('2026-04-02');
  });

  it('re-reads the date when the tab becomes visible or regains focus (background timers can be paused)', () => {
    vi.setSystemTime(new Date('2026-03-31T12:00:00Z'));
    const { result } = renderHook(() => useToday('UTC'));
    expect(result.current).toBe('2026-03-31');
    vi.setSystemTime(new Date('2026-04-01T09:00:00Z')); // the clock jumps without the timer firing
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(result.current).toBe('2026-04-01');
    vi.setSystemTime(new Date('2026-04-02T09:00:00Z'));
    act(() => { dispatchEvent(new Event('focus')); });
    expect(result.current).toBe('2026-04-02');
  });

  it('is undefined until the group (and its time zone) is known', () => {
    const { result, rerender } = renderHook(({ tz }) => useToday(tz), { initialProps: { tz: null as string | null } });
    expect(result.current).toBeUndefined();
    vi.setSystemTime(new Date('2026-03-31T12:00:00Z'));
    rerender({ tz: 'UTC' });
    expect(result.current).toBe('2026-03-31');
  });

  it('a "last 7 days" list built on it drops an expense at midnight with no new data', () => {
    vi.setSystemTime(new Date('2026-02-07T23:59:00Z'));
    const list = [{ expenseId: 'e1', expenseDate: '2026-02-01', description: 'Taxi' }] as unknown as ExpenseDoc[];
    const { result } = renderHook(() => {
      const today = useToday('UTC');
      return filterExpenses(list, { ...NO_FILTERS, period: 'last7' }, () => ({ label: '', today }));
    });
    expect(result.current).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(61_000); });
    expect(result.current).toHaveLength(0);
  });
});
