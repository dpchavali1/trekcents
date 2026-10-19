import { addedOnIfLate } from '../../src/domain/dates';

const ms = Date.UTC(2026, 9, 10, 2, 0); // 10 Oct 02:00 UTC = 9 Oct evening in Chicago

test('a pre-start expense shows the group-local day it was entered', () => {
  expect(addedOnIfLate(ms, '2026-09-30', '2026-10-01', 'America/Chicago')).toBe('2026-10-09');
});

test('nothing for on-time expenses or a missing timestamp', () => {
  expect(addedOnIfLate(ms, '2026-10-01', '2026-10-01', 'UTC')).toBeNull();
  expect(addedOnIfLate(undefined, '2026-09-30', '2026-10-01', 'UTC')).toBeNull();
});
