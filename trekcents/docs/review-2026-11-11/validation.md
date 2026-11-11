# Review validation

Baseline `b726d03`, November 11, 2026. No production requests or deployments.

| Check | Outcome |
| --- | --- |
| App lint | Passed on Node 24.21.0 |
| App TypeScript | Passed on Node 24.21.0 |
| Worker TypeScript | Passed on Node 24.21.0 |
| Worker tests | 51 files, 583 tests passed on Node 24.21.0 |
| Web TypeScript + production build | Passed on Node 24.21.0 |
| Web tests | 60 files, 433 tests passed on Node 24.21.0 |
| Admin TypeScript + production build | Passed on Node 24.21.0 |
| Admin tests | 1 file, 3 tests passed (initial Node 22.22.2 run) |
| Chromium browser E2E | 6 tests passed on Node 24.21.0, 56 seconds |
| Admin defect reproductions | All three reproduced on Node 24.21.0 with actual handlers, real migrations and in-memory SQLite |
| Share cleanup defect reproduction | Reproduced on Node 24.21.0 with actual TS module and rejecting mocked native boundary |

Browser E2E covers light/dark layouts at 320px with axe checks, largest text step, two-user join/edit/conflict/revoke, sign-out followed by Back, and payment confirmation arriving without reload. Firefox and WebKit were not run in this review. No native device build/test or authenticated admin browser test was performed.

App Jest could not be completed: initial discovery/startup made no test progress. Retried with supported Node 24, one worker, Watchman disabled, narrow source/test/plugin roots and a fresh cache. Do not interpret this as a test failure or a passing app suite. The initial Node metadata test passed. Root cause of the Jest startup stall was not established.

Worker tests initially failed in the sandbox because local loopback listening was forbidden (`EPERM`); rerunning with approved local-runtime access passed. Chromium E2E also used approved local browser/server access.

An early app typecheck attempt after adding the executable review reproduction pulled worker-only D1 types into the app compilation. The review artifact was moved to `.mjs.txt`, outside source discovery; the subsequent app typecheck passed. This was introduced and resolved during review, not a project finding.

From the `trekcents/` app directory, use Node 24.21.0 and pnpm 10.34.8:

```sh
pnpm run lint
pnpm run typecheck
pnpm -C worker run typecheck
pnpm -C worker test
pnpm -C web run build
pnpm -C web test
pnpm -C admin/ui run build
pnpm -C admin/ui test
pnpm -C web run e2e --project=chromium
node --experimental-transform-types --import ./scripts/register-ts.mjs --input-type=module < docs/review-2026-11-11/admin-reproductions.mjs.txt
node --input-type=module < docs/review-2026-11-11/share-cleanup-reproduction.mjs.txt
```

The reproduction assertions describe defects, not intended behavior, and are not part of normal test discovery. Review logs are alongside this file. Build outputs and local E2E storage were generated only in their existing ignored locations. Existing untracked user files were preserved.
