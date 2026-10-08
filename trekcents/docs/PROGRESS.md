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
| T05 | `v2/t05-auth-rules` | Done (emulator); staging project not created (owner) | `npm run test:emulator` 23/23: AT-023/024/025 on Firestore+Storage rules and on the functions guard, AT-039 restart on the RN Auth build vs Auth emulator; AT-037 in jest (8 tests); jest 87/87 total; tsc ✓; lint 0 errors; functions build ✓ |
| T06… | — | Not started | |

## Notes for next session

- **T04 device check still owed:** dev build on Android + iOS, save offline → force-stop → relaunch → expense + outbox row present (ADR-001 consequence). Not run; `src/data/*` isn't wired into the UI until T09.
- **T07 server contract (from T04):** replay only *committed* results for a known `operationId`; re-evaluate conflicts/rejections on retry, otherwise "Try again" and rebased "Review mine" can never succeed. Fake server in `tests/data/harness.ts` encodes this.
- T04 leaves for later: "Use latest" conflict choice (T07), participant commands in the outbox (T06; the ordering rule already exists), copying receipts into app storage (T08), i18n of status copy (T11), pruning old SYNCED outbox rows.

- Use Node 24: `source ~/.nvm/nvm.sh && nvm use` (reads `.nvmrc`).
- npm 11 blocks postinstall for `@firebase/util` and `protobufjs`; both optional, left blocked.
- `npm audit` reports 62 transitive dev-dependency advisories; not addressed (`--force` would break SDK pins).
- `src/domain/*` is not yet used by the app UI. V1 `src/calc.js` still drives screens until T09.
- **T05 outcomes for T06+:**
  - Every callable starts with `requireAccess(db, req.auth, groupId, READ|WRITE|OWNER, tx)` (`functions/src/access.ts`); pass `tx` when writing. Error codes live in `src/domain/commandErrors.ts`.
  - App-side cloud actions go through `runCloudCommand(cloudSessionDeps(), …)` (`src/data/session.ts`); it reports success only when the server resolves.
  - Functions are bundled with esbuild, so they can import `src/domain/*` at runtime (shared validators, spec 8.3).
  - V2 uses its own named Firebase app (`trekcents-v2`) so V1's default app is untouched. The env comes from `EXPO_PUBLIC_FIREBASE_ENV`; a release build without it gets `NOT_CONFIGURED`.
  - The Firestore emulator runs on **8181** (8080 is used by another local service).
  - Not in T05: the revoke/invite/create callables (T06). The UI half of AT-025 (purge after pending work) waits for T09. AT-039 still needs a device restart check.
- ADR-001's `customConditions` idea doesn't work: `@firebase/auth` lists `types` first, so TS always gets the web typings. Used a shim instead (`src/types/firebase-auth-rn.d.ts`). Expo's base tsconfig already sets the condition, and Metro loads the RN build.
- Emulators need **JDK 21** (`~/jdk21` exists locally: `export JAVA_HOME=~/jdk21/Contents/Home`). CI uses `actions/setup-java` 21.
- `src/domain/categories.ts` replaces V1 `src/categories.js` only when T09/T10 wire it in; V1 file untouched.
