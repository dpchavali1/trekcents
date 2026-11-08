// Regression coverage for the exported money-allocation primitive. In particular, an empty or zero-weight split
// must fail with a domain error instead of throwing a low-level division-by-zero exception.
import { AllocationFailure, largestRemainder } from '../../src/domain/allocate';

const failure = (code: string) => expect.objectContaining({ detail: { code } });

describe('largestRemainder input safety', () => {
  test.each([NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid amount %s before BigInt conversion', (amount) => {
      expect(() => largestRemainder(amount, new Map([['a', 1n]]))).toThrow(failure('INVALID_AMOUNT'));
    },
  );

  test('retains the existing explicit negative-amount domain error', () => {
    expect(() => largestRemainder(-1, new Map([['a', 1n]]))).toThrow(failure('NEGATIVE_AMOUNT'));
  });

  test.each([
    new Map<string, bigint>(),
    new Map([['a', 0n]]),
    new Map([['a', 0n], ['b', 0n]]),
    new Map([['a', 2n], ['b', -1n]]),
  ])('rejects empty, zero-total or negative-weight allocations', (weights) => {
    expect(() => largestRemainder(101, weights)).toThrow(failure('BAD_WEIGHTS'));
  });

  test('handles zero amounts with valid weights without introducing cents', () => {
    expect([...largestRemainder(0, new Map([['a', 3n], ['b', 1n]]))]).toEqual([['a', 0], ['b', 0]]);
  });

  test('preserves total exactly and allocates deterministically under permutations', () => {
    // Fixed pseudo-random generator: reproducible in CI and across platforms, no dependency needed.
    let seed = 123456789;
    const rand = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed; };
    for (let iteration = 0; iteration < 1000; iteration++) {
      const count = 1 + rand() % 20;
      const amount = rand() % 10000000;
      const weights = Array.from({ length: count }, (_, i) => [String(i).padStart(3, '0'), BigInt(rand() % 1000 + 1)] as const);
      const first = largestRemainder(amount, new Map(weights));
      const reversed = largestRemainder(amount, new Map([...weights].reverse()));
      expect([...first.values()].reduce((sum, n) => sum + n, 0)).toBe(amount);
      for (const [id, portion] of first) {
        expect(Number.isSafeInteger(portion)).toBe(true);
        expect(portion).toBeGreaterThanOrEqual(0);
        expect(reversed.get(id)).toBe(portion);
      }
    }
  });
});
