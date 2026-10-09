# T13 QA report — fresh launch

Date: 2026-10-08 (America/Chicago). Branch: `codex/t13-qa`, based on T11 commit `58709d1`.

**Status: local QA complete; T13 remains open for staging, device evidence and recovery.** This report does not certify a signed APK, iOS readiness or public-release readiness.

## Scope

The owner confirmed there are no installed V1 users or legacy data to preserve. AT-029/030 and the legacy ownership portion of AT-043 are not applicable. Existing legacy tests still run as regression checks; they do not make migration a launch requirement. SQLite upgrades for future app versions remain required.

The owner has deferred T14 because no production release is planned. Device installation/testing remains pending and can proceed through an internal preview independently of production release preparation. Public-release gates below are retained for future reference; they do not block local development.

## Executed locally

| Check | Result | Evidence |
|---|---|---|
| Node tests | 11 passed | `npm run test:node` as part of `npm test` |
| Jest | 228 passed, 27 suites | `npm test`; includes real host SQLite files and rendered component tests |
| TypeScript | Passed | `npm run typecheck` |
| Lint | Zero errors; 23 existing legacy warnings | `npm run lint` |
| Functions build | Passed | Build/typecheck before emulator suite |
| Firebase emulator suite | 90 passed, 9 suites | Auth, Firestore, Storage, Functions; demo project only |
| iOS + Android JS/Hermes export | Passed | `expo export --platform ios --platform android --max-workers 2 --output-dir /private/tmp/trekcents-t13-export`; emulator configuration |
| Whitespace check | Passed | `git diff --check` |
| Expo dependency compatibility | Local SDK map reports up to date | `expo install --check` ran offline; CLI warns validation is unreliable without the online versions endpoint |

The export produced iOS and Android Hermes bundles. It is not a native compile, signed build, installation, runtime smoke test or staging deployment. No production data was created by these tests.

Local run logs are `/private/tmp/trekcents-t13-{tests,lint,emulator,export}.log`; these are temporary evidence, not committed release artifacts. Runtime: Node 24.21.0, Java 21 for emulators, Expo SDK 57.

## T13 fixes and new evidence

- **AT-045 diagnostics:** sync and receipt cleanup previously logged raw errors; listener logs included a group-specific location. All three now emit fixed event names and allowlisted codes through `src/data/diagnostics.ts`. Messages, stacks, details, paths, payloads and arbitrary codes are excluded. Tests inject descriptions, names, amounts, signed URLs, invite/auth tokens, account/group IDs, cyclic objects and throwing getters. An architecture test rejects direct console/logger calls outside the diagnostic boundary in V2 sources and function handlers. This covers authored logging; SDK/platform logging and future monitoring integrations still need release review.
- **AT-035 cold reopen:** a real host SQLite fixture contains 20 participants and 1,000 server expenses, then queues an edit, deletion and new expense. Reopening the database preserves all three operations, the 1,000 active expenses, exact independently calculated paid/share/balance values, matching Home totals and settlement conservation.
- The host fixture measured the cold dashboard read/calculation at **15 ms** and cached Home data read at **5 ms** in this run. These are observations on this Mac under Node, not mobile budgets, UI-interactivity times or Hermes/device measurements. The existing domain test also exercises 20 participants / 1,000 expenses with a host-only 250 ms bound.

## Acceptance traceability

“Automated pass” describes the corresponding local suite, not completion of required physical-device/staging evidence. File names below are relative to `tests/`.

| ID | Local evidence/status | Remaining evidence |
|---|---|---|
| AT-001 | Automated pass: `domain/settle.test.ts` | Signed-app USD smoke |
| AT-002 | Automated pass: `domain/settle.test.ts`, `domain/money.test.ts` | Cross-platform remainder check |
| AT-003 | Automated pass: `domain/settle.test.ts`, `ui/t11.test.tsx` sample fixture | Device sample balances |
| AT-004 | Automated pass: `domain/settle.test.ts`, `emulator/groups.test.ts` | Two-device staging |
| AT-005 | Automated pass: `domain/settle.test.ts`, `emulator/groups.test.ts` | Two-device staging |
| AT-006 | Automated pass: `domain/settle.test.ts`, `ui/sheets.test.tsx`, `emulator/groups.test.ts` | Device share-earlier flow |
| AT-007 | Automated pass: `ui/entryForm.test.ts`, `emulator/groups.test.ts` | Device inline date error |
| AT-008 | Automated pass: `domain/settle.test.ts`, `emulator/groups.test.ts` | Device explicit split preservation |
| AT-009 | Automated pass: `domain/settle.test.ts`, `emulator/groups.test.ts` | Device date edit |
| AT-010 | Automated pass: `domain/money.test.ts`, `ui/entryForm.test.ts` | Device manual rate/save |
| AT-011 | Automated pass: `domain/money.test.ts`, `ui/models.test.ts` | Per-group currency display |
| AT-012 | Automated pass: `domain/money.test.ts` | JPY/KWD device fixtures |
| AT-013 | Automated pass: money/expense command and entry-form suites | Device validation/no write |
| AT-014 | Automated pass: `domain/categories.test.ts` | Device category smoke |
| AT-015 | Automated pass: `ui/categories.test.tsx`, `data/categories.test.ts` | Device trip-local remembered choice |
| AT-016 | Automated pass: category suites, including 505-expense emulator archive | Device confirmation/restart |
| AT-017 | Automated pass: `domain/categories.test.ts`, `ui/models.test.ts` | Device More/Show fewer |
| AT-018 | Automated pass: `ui/screens.test.tsx` | Device quick-pick save |
| AT-019 | Automated pass: `data/store.test.ts` real SQLite reopen + photo draft reference | Signed app force-stop; actual photo file survives |
| AT-020 | Automated pass: `data/store.test.ts`, `emulator/expenses.test.ts` | Real network reconnection |
| AT-021 | Automated pass: `emulator/expenses.test.ts` | Two-device staging conflict resolution |
| AT-022 | Automated pass: data/emulator receipt suites | Android/iOS transport and retry |
| AT-023 | Automated pass: emulator rules/access/groups suites | Staging denial and receipt access |
| AT-024 | Automated pass: emulator rules/access/category suites, viewer screen test | Staging viewer denial |
| AT-025 | Automated pass: emulator denial/listener suites and removal tests | Staging mid-session revoke/pending-work resolution |
| AT-026 | Backend emulation passes: receipt bytes read by second authorized client | Actual Android → iOS staging join/receipt |
| AT-027 | Automated pass: `ui/t11.test.tsx` BOM/escaping/formula/Unicode checks | OS export and spreadsheet opening |
| AT-028 | Automated pass: `ui/t11.test.tsx`, `ui/i18nCoverage.test.ts` | Device overflow, native-speaker translation review |
| AT-029 | Not applicable: fresh launch | None |
| AT-030 | Not applicable: no old installed app | Fresh signed-app install still required |
| AT-031 | Automated pass: `ui/t11.test.tsx` sample isolation/no auth-cloud calls | Clean-device offline sample |
| AT-032 | Theme contrast tests pass; earlier limited iOS simulator screenshots | 320 dp, 200% font, light/dark, landscape, screen readers |
| AT-033 | Automated pass: `data/store.test.ts` concurrent submissions | Rapid taps in signed app |
| AT-034 | Automated pass: `emulator/expenses.test.ts`, refusal/export UI coverage | Offline staging revoke then reconnect/export |
| AT-035 | Automated pass: `domain/settle.test.ts`, new `data/scale.test.ts` | Mid-range Android performance and scrolling |
| AT-036 | Automated pass: `ui/screens.test.tsx`, `ui/sheets.test.tsx`, `ui/categories.test.tsx` | Hardware back, keyboard and navigation |
| AT-037 | Automated pass: `data/session.test.ts` | Fresh offline device create/join error |
| AT-038 | Gap: anonymous uninstall warning exists; recovery is not implemented | Recovery provider decision/implementation and reinstall test before public launch |
| AT-039 | RN Auth build restart test passes against Auth emulator | Ordinary native app restart with same uid |
| AT-040 | Automated pass: `data/store.test.ts` interrupted/outbox recovery | Signed offline force-stop/reopen |
| AT-041 | Architecture restriction and server-side upload/finalization tests pass | Approved file transport on actual Android + iOS |
| AT-042 | Emulator future access denial and explicit SQLite removal tests pass | Staging revoke, managed-file cleanup, no export-erasure promise |
| AT-043 | Legacy ownership race not applicable; ordinary access/re-admission regression tests retained | Staging access/revocation checks remain required |
| AT-044 | Automated pass: `data/store.test.ts`, `ui/screens.test.tsx` | Pending totals/badges through restart on device |
| AT-045 | New diagnostic payload tests and logging architecture guard pass | Review SDK/platform and future monitoring output on signed builds |

## Open gates

1. **Staging unavailable:** `src/data/cloud.ts` has `STAGING_CONFIG = null`. `.firebaserc` contains a staging alias, which is not evidence of an existing/configured/deployed staging backend. Provision/configure staging and obtain approval for cloud/billing/deployment changes before two-device staging QA. Do not substitute production.
2. **Recovery gap:** uninstalling an anonymous-only app can lose access. The current Settings warning acknowledges this; it does not satisfy a recoverable identity/reinstall path. The public-release profile needs the owner-selected recovery provider and associated implementation. This gap was already outside the anonymous-only initial phase.
3. **Device evidence deferred:** Android/iOS signed builds, force-stop/relaunch, upload transport, accessibility, OS sharing, performance and two-device staging are unverified in this T13 run. Use `TEST_GUIDE.md` when an internal test build is available; T14 is deferred.
4. **Scale UI unmeasured:** `ExpenseList` currently mounts all visible rows in the Group scroll view. The host calculation fixture does not establish acceptable 1,000-row device rendering/scrolling or memory use. Record that measurement and optimize if it misses the budget.
5. **Localization review:** Hindi/Telugu remain marked pre-release pending native-speaker review.

## Backout

The diagnostic change does not change storage schemas, cloud contracts, money calculations or queued data. Reverting the T13 runtime change restores the previous logging behavior; it also restores the privacy defect. Tests and documents can be reverted independently. No backend or release deployment occurred.

## Subsequent Android smoke — 2026-10-08

A standalone test-signed APK was subsequently built and installed on Samsung SM-S948U1 / Android 17. Initial startup crashed because Hermes Intl.NumberFormat rejected BigInt; the formatter now uses a safe whole-part Number and exact fraction string. A host regression simulates the rejection. The corrected APK opens Home and the SQLite sample trip at INR 8,500.00. Updated automated checks pass: 229 Jest tests, 11 Node tests, typecheck and lint with zero errors. See `../BUILD_STATUS.md` for artifact/hash/build details.

This adds basic physical Android startup/sample evidence to AT-031 and currency display. Full accessibility/language/export/offline/restart/performance tests, staging/two-device checks and iOS testing remain pending. The APK's cloud is unconfigured; it does not enable shared-group testing.
