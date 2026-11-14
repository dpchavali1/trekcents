# Focused reproduction results

Run November 8, 2026, against commit c933810 plus the existing working tree. Node 22.22.2, pnpm 10.34.8. These assert current defects and passed; they are not regression tests asserting desired behavior. Full baseline suites were subsequently run with Node 24.21.0 (see sibling logs and the main report).

- Worker: `pnpm exec vitest run test/review-1108-diagnostics.test.ts` — 1 file, 2 tests passed. The initial sandbox run could not open the local runtime listener; the authorized unsandboxed rerun passed in 2.29 seconds.
  - Direct deletion refused with RECEIVER_LEFT; the equivalent request approved and changed the departed receiver balance from 0 to 10000 minor units.
  - After account deletion, the roster contained Former member while listRequests still contained Bobby Private.
- Web: `pnpm exec vitest run --configLoader runner test/review-1108-diagnostics.test.tsx` — 1 file, 1 test passed in 783 milliseconds.
  - After panel unmount and an account change, the second real import request contained Private taxi and X-Expected-Account: account-B.

After the runs, the diagnostic files were moved here with .txt suffixes so normal test discovery cannot mistake passing defect assertions for regression protection. To rerun, copy each into the original worker/test or web/test location before invoking its command; imports are relative to those original locations. Remove the temporary copies afterward. The network is intercepted by the web reproduction; Worker storage is local test D1.
