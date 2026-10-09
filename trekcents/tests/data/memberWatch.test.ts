import { createMemberWatch } from '../../src/data/syncCursor';
import { openTestDb } from './harness';

test('first sighting is a baseline; a rise reports the number who joined; a drop reports nothing', async () => {
  const w = createMemberWatch(await openTestDb());
  expect(await w.observe('g1', 1)).toBe(0);
  expect(await w.observe('g1', 1)).toBe(0);
  expect(await w.observe('g1', 3)).toBe(2);
  expect(await w.observe('g1', 3)).toBe(0);
  expect(await w.observe('g1', 2)).toBe(0);
  expect(await w.observe('g1', 3)).toBe(1);
  expect(await w.observe('g2', 5)).toBe(0); // per group
});
