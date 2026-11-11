import { describe, expect, it } from 'vitest';
import { atLeast, link, parseRoute, roleName } from './nav';
import { deltaTone } from './format';
import { filterCases } from './pages/Support';
import type { CaseRow } from './api';

describe('parseRoute', () => {
  it('reads page and id', () => {
    expect(parseRoute('#/groups/abc_DEF-123')).toEqual({ page: 'groups', param: 'abc_DEF-123' });
    expect(parseRoute('#/overview')).toEqual({ page: 'overview', param: null });
    expect(parseRoute('')).toEqual({ page: '', param: null });
  });
  it('round-trips links and survives a malformed escape', () => {
    expect(parseRoute(link.account('u_1-2')).param).toBe('u_1-2');
    expect(parseRoute(link.case(42))).toEqual({ page: 'support', param: '42' });
    expect(parseRoute('#/accounts/%E0%A4%A')).toEqual({ page: 'accounts', param: null });
  });
});

describe('roles', () => {
  it('ranks roles and refuses unknown ones', () => {
    expect(atLeast('SECURITY_ADMIN', 'OPERATIONS_ADMIN')).toBe(true);
    expect(atLeast('SUPPORT_READONLY', 'SUPPORT_OPERATOR')).toBe(false);
    expect(atLeast('NOBODY', 'SUPPORT_READONLY')).toBe(false);
    expect(roleName('SUPPORT_READONLY')).toBe('Support (read-only)');
    expect(roleName('NEW_ROLE')).toBe('NEW_ROLE');
  });
});

describe('deltaTone', () => {
  it('colors by the metric direction that is good news', () => {
    expect(deltaTone(5, 'up')).toBe('good');
    expect(deltaTone(5, 'down')).toBe('bad'); // more locked accounts is not success
    expect(deltaTone(-2, 'down')).toBe('good');
    expect(deltaTone(5)).toBe('neutral');
    expect(deltaTone(0, 'up')).toBe('neutral');
  });
});

describe('filterCases', () => {
  const row = (id: number, status: string, category: string, summary: string): CaseRow => ({
    ref: `MS-${id}`, id, category, status, summary, accountUid: null, groupId: null, openedBy: 'a', createdAt: 0, updatedAt: 0, closedAt: null,
  });
  const cases = [row(1, 'open', 'sync', 'Push not arriving'), row(2, 'waiting', 'invite', 'Link expired'), row(3, 'closed', 'sync', 'Fixed')];
  it('filters by status, category and text', () => {
    expect(filterCases(cases, 'active', 'all', '').map((c) => c.id)).toEqual([1, 2]);
    expect(filterCases(cases, 'all', 'sync', '').map((c) => c.id)).toEqual([1, 3]);
    expect(filterCases(cases, 'all', 'all', 'ms-2').map((c) => c.id)).toEqual([2]);
    expect(filterCases(cases, 'open', 'all', 'push').map((c) => c.id)).toEqual([1]);
  });
});
