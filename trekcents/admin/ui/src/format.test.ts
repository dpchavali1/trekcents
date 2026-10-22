import { describe, expect, it } from 'vitest';
import { ago, date, delta, num } from './format';

describe('format', () => {
  it('formats numbers and dates', () => {
    expect(num(12345)).toBe('12,345');
    expect(date(Date.UTC(2026, 9, 22))).toBe('2026-10-22');
  });
  it('describes elapsed time', () => {
    const now = 10 * 86_400_000;
    expect(ago(null, now)).toBe('never');
    expect(ago(now - 30_000, now)).toBe('just now');
    expect(ago(now - 5 * 60_000, now)).toBe('5m ago');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(ago(now - 2 * 86_400_000, now)).toBe('2d ago');
  });
  it('computes the change against the previous point', () => {
    expect(delta(undefined)).toBeNull();
    expect(delta([4])).toBeNull();
    expect(delta([4, 7])).toEqual({ diff: 3, up: true });
    expect(delta([7, 4])).toEqual({ diff: -3, up: false });
  });
});
