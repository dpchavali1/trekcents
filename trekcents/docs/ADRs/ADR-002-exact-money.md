# ADR-002: Exact money arithmetic

**Status:** Accepted (implemented in T02, `src/domain/money.ts`) · **Date:** 2026-10-08 · **Spec:** 5.1, 5.2

## Decision
- **Integer minor units:** all stored amounts are integer minor units (`Number`, kept within `Number.MAX_SAFE_INTEGER`). The cap is 1,000,000,000 major units per expense.
- **Exponents:** minor-unit exponents come from `src/domain/currencies.ts`, which is versioned (`CURRENCY_TABLE_VERSION`). It matches the SIX ISO 4217 list published 2026-09-17: 155 codes, no fund or metal codes.
- **Rates:** stored as canonical decimal **strings** (≤12 integer digits, ≤10 decimals) and never parsed to floats.
- **Conversion:** a single `BigInt` multiplication, `originalMinor × rate × 10^toExp / 10^(fromExp+rateDecimals)`, rounded **once, HALF_UP**. The result is stored as `convertedGroupAmountMinor` and never recomputed.
- **Split remainders:** leftover minor units go one each to participant IDs in ascending **code-unit** order (not locale order), so every platform agrees.
- **Settle-up:** a greedy match of the largest debtor to the largest creditor, with ties broken by participant ID. It is not claimed to give the minimum number of transfers.

## Alternatives rejected
- **decimal.js / big.js:** a dependency for one multiplication; BigInt is native in Hermes and Node.
- **Float math with rounding:** fails `0.1 × 3`-type cases. The spec forbids it.

## Consequences
- **Migration (T12):** V1 assigns leftover paise by member list order. Migrated participant IDs must therefore sort in the legacy member order (e.g. `p00-…`, `p01-…`), so V1 balances reproduce exactly.
- **Device check:** BigInt behaviour on Hermes is assumed from Hermes documentation. It still needs a smoke test on a real device build (T04/T09).
