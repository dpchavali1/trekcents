# TrekCents V2 progress

Plan: `docs/V2_PHASE0_PLAN.md`. One branch per ticket, stacked; nothing pushed or deployed unless noted.

| Ticket | Branch | Status | Evidence |
|---|---|---|---|
| T00 | `v2/phase0-plan` | Done | Plan committed |
| T00b | `v2/t00b-tooling` | Done (local) | typecheck ✓, lint 0 errors (23 V1 warnings), node tests 11/11, expo-doctor 21/21 |
| T02 | `v2/t02-money` | Done (local) | jest 32/32 covering AT-001–013 + seeded invariant test; Node only, not yet run on Hermes/device |
| T01 | `v2/t01-contract` | Done (local); ADR-001/003/004 accepted by owner 2026-10-08 | ADRs in `docs/ADRs/`, `schema.ts`, currency table = SIX list 2026-09-17 |
| T03 | `v2/t03-categories` | Done (local) | jest 50/50 total; AT-014–018 (AT-018 UI half pending T09/T10) |
| T04 | `v2/t04-local-store` | Done (local); device kill/relaunch not yet run | jest 79/79 total (29 new): AT-019/020/033/040/044 simulated on real SQLite files (node:sqlite) incl. kill mid-send; AT-039 moved to T05 (needs Auth); expo-doctor 21/21 |
| T05… | — | Not started | |

## Notes for next session

- **T04 device check still owed:** dev build on Android + iOS, save offline → force-stop → relaunch → expense + outbox row present (ADR-001 consequence). Not run; `src/data/*` isn't wired into the UI until T09.
- **T07 server contract (from T04):** replay only *committed* results for a known `operationId`; re-evaluate conflicts/rejections on retry, otherwise "Try again" and rebased "Review mine" can never succeed. Fake server in `tests/data/harness.ts` encodes this.
- T04 leaves for later: "Use latest" conflict choice (T07), participant commands in the outbox (T06; the ordering rule already exists), copying receipts into app storage (T08), i18n of status copy (T11), pruning old SYNCED outbox rows.

- Use Node 24: `source ~/.nvm/nvm.sh && nvm use` (reads `.nvmrc`).
- npm 11 blocks postinstall for `@firebase/util` and `protobufjs`; both optional, left blocked.
- `npm audit` reports 62 transitive dev-dependency advisories; not addressed (`--force` would break SDK pins).
- `src/domain/*` is not yet used by the app UI. V1 `src/calc.js` still drives screens until T09.
- T05 must add `customConditions: ["react-native"]` (or a shim) so TS sees `getReactNativePersistence` (ADR-001).
- `src/domain/categories.ts` replaces V1 `src/categories.js` only when T09/T10 wire it in; V1 file untouched.
