import { describe, expect, it } from 'vitest';
import { idempotencyKeyFor } from './api';

describe('idempotencyKeyFor', () => {
  const lockA = { path: '/accounts/lock', uid: 'uid_a', confirm: 'LOCK', reasonCode: 'ABUSE' };

  it('reuses the key for the same action until it settles definitely', () => {
    const first = idempotencyKeyFor(lockA);
    first.settle(false); // lost response / 5xx: may have committed
    const retry = idempotencyKeyFor({ ...lockA });
    expect(retry.key).toBe(first.key);
    retry.settle(true); // server answered
    expect(idempotencyKeyFor(lockA).key).not.toBe(first.key);
  });

  it('gives a different target or payload its own key, whatever the field order', () => {
    const a = idempotencyKeyFor(lockA);
    expect(idempotencyKeyFor({ ...lockA, uid: 'uid_b' }).key).not.toBe(a.key);
    expect(idempotencyKeyFor({ ...lockA, reasonCode: 'OTHER' }).key).not.toBe(a.key);
    expect(idempotencyKeyFor({ reasonCode: 'ABUSE', confirm: 'LOCK', uid: 'uid_a', path: '/accounts/lock' }).key).toBe(a.key);
    a.settle(true);
  });

  it('renews a key held long enough that the server may have forgotten it', () => {
    const t = 1_000_000;
    const old = idempotencyKeyFor({ path: '/x', n: 1 }, t);
    expect(idempotencyKeyFor({ path: '/x', n: 1 }, t + 13 * 3_600_000).key).not.toBe(old.key);
  });
});
