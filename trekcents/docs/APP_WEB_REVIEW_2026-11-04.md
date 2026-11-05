# App and web review — 2026-11-04

Scope: Expo mobile app, standalone React web app, shared accounting/import code, and the consumer Worker's authentication, authorization, feeds, receipts, notifications and deletion paths. The admin deletion workflow was inspected where it can destroy consumer data. This was a source review with local validation, not a production penetration test or a complete native-device/accessibility certification. No implementation changes were made.

Priority: P1 = high impact, fix first; P2 = functional/reliability defect; P3 = lower priority operational/performance issue. Source locations refer to the reviewed checkout.

## Findings

### 1. P1 — Web accounts inherit another person's payment destinations

Sources: `web/src/groups/localPrefs.ts:7`, `web/src/auth/session.tsx:17`, `web/src/routes/Group.tsx:494`.

Payment handles use one browser-wide localStorage key. Session cleanup and account changes clear groups, receipts and item details but leave payment handles. Sign in as Alice, save her payment handle, sign out and sign in as Bob: Bob's reminders can include Alice's payment destination. This exposes Alice's handle and can direct Bob's incoming repayments to Alice.

Scope handles by uid, clear the active account's sensitive preferences on sign-out/deletion, and define a safe migration for the old unscoped key. Cover two-account switching and multiple tabs.

### 2. P1 — Mobile Sign out leaves the native session valid on the server

Sources: `src/features/settings/SettingsSheet.tsx:237`, `src/data/cloud.ts` (`forget`), `worker/src/nativeAuthRoutes.ts:19`, `worker/src/nativeSession.ts:10`.

The Sign out action takes the same local reset path as Reset, deleting stored credentials without calling `/v1/auth/session/logout`. The server already implements that endpoint, but the app does not use it. A copied access token remains usable until expiry; a copied refresh credential can keep the session live within the 90-day idle and one-year absolute limits.

Revoke the current native session before discarding its credentials when online. Define and disclose the offline sign-out behavior, with a durable revocation mechanism if required. Keep this separate from the intentionally local Remove trip data action.

### 3. P1 — Scheduled deletion can destroy a group after cancellation succeeds

Sources: `worker/src/groupDeletion.ts:16`, `worker/src/admin/maintenance.ts` (`cancelGroupDeletion`), `worker/src/groupData.ts` (`deleteGroupRows`).

The cron selects scheduled groups once, then deletes receipt objects and group rows without rechecking or claiming the schedule atomically. Cancellation can succeed while object deletion is in progress; the cron still deletes the group. Its final conditional status update then affects no rows, leaving a cancelled schedule for a deleted group. Cancellation also races rescheduling.

A deterministic mocked interleaving reproduced `{ deleted: 1, status: 'cancelled', groupExists: false }` using the actual executor. Claim the schedule through an atomic state transition and make cancellation respect that state before destructive work begins. Also account for partial R2 deletion: a bucket error currently leaves a live group with already-deleted photos until a later retry.

### 4. P2 — iOS device push tokens are sent to the Android FCM delivery path

Sources: `src/data/pushNative.ts:24`, `src/data/push.ts` (`startPushRegistration`), `worker/src/push.ts` (`sendOne`).

The client drops the token's platform/type and registers its string unchanged. The Worker sends every token through FCM HTTP v1. Expo's native device token is an APNs token on iOS and an FCM token on Android; the repository has no APNs sender or iOS FCM-token conversion. iOS notifications cannot be delivered by this path.

Preserve platform and delivery environment in the registration contract and implement direct APNs delivery for iOS, with local signing/credentials. Verify real-device delivery and cold-start taps. Reference: [Expo SDK 58 notification token types](https://docs.expo.dev/versions/v58.0.0/sdk/notifications/).

### 5. P2 — An incorrect email-enrollment code signs the web user out

Sources: `web/src/auth/api.ts:26`, `web/src/routes/EmailSignIn.tsx` (`verify`), `worker/src/webauth/enroll.ts` (`invalid`).

An incorrect enrollment code returns 401/AUTH_REQUIRED from `v2VerifyEmailEnroll`. The generic API client interprets every 401 outside `/v1/auth/` as an expired session. Enrollment uses `/v1/call/`, so a typing error clears the authenticated UI and its private local state even though the session is still valid.

A targeted invocation of the real API wrapper reproduced one `session-expired` event for this response. Distinguish failed proof verification from expired authentication, preferably with a separate error contract.

### 6. P2 — Recent closed requests can hide requests still awaiting consent

Source: `worker/src/membership.ts:559`.

`listRequests` combines pending requests with the last month's closed requests, sorts all by creation time and limits the result to 50. Fifty newer closed requests can push an older pending request out of the response. Both clients derive their voting UI from this list, so the request becomes unavailable to answer or cancel through the ordinary UI while it can still block another operation. Held receipt completion also depends on seeing its request in this response.

Return pending requests independently of bounded closed history, or paginate with explicit completeness. Test an older pending request plus at least 50 newer closed ones.

### 7. P2 — Splitwise refunds are imported as positive spending

Source: `src/import/splitwise.ts` (`parseSplitwiseCsv`, cost parsing; `buildSplitwiseExpense`).

Cost parsing removes a leading minus before validation. A valid `-20.00` refund with Alice `-10.00` and Bob `10.00` is accepted as a positive 2,000-minor-unit expense paid by Bob and split between both people. A targeted run reproduced this exact result. Its net balance effect can match the refund, but spending totals, payer history and personal spending are wrong.

Reject negative-cost rows explicitly until signed refunds are supported throughout accounting. Do not silently transform them into ordinary expenses.

### 8. P2 — Web receipt bytes are lost on reload, including while waiting for approval

Source: `web/src/receipts/upload.ts:14` and `:23`.

Both pending uploads and photos attached to approval requests exist only in module-level Maps. Reloading, closing the tab or browser eviction loses the only copy while the expense or approval request still names the receipt. Approval can happen days later, so requiring the originating page to remain alive makes photo loss especially likely. The current tests preserve the module instance and do not cover a real reload.

Persist account-scoped pending bytes in IndexedDB with retention and sign-out cleanup, or introduce a server-side staged-upload lifecycle. At minimum explain the limitation before accepting the photo/request.

### 9. P2 — Production CSP blocks the report's print stylesheet

Sources: `web/public/_headers`, `web/src/groups/printHtml.ts:13`, `src/domain/printableHtml.ts:11`.

The PDF/print flow injects a document containing an inline `<style>` into an iframe's `srcdoc`. The iframe inherits the parent's CSP, whose `style-src 'self'` blocks that style block. Browser verification under that policy produced the CSP violation and the default computed color instead of the injected style. Report typography, alignment and page-break rules therefore disappear in production.

Serve the report stylesheet from an allowed same-origin URL or authorize the exact static style with a CSP hash. Add a browser check with deployed headers; the existing CSP test only checks the outer index HTML.

### 10. P2 — The mobile request timeout stops before reading the response body

Source: `src/data/cloud.ts:94`.

The abort timer is cleared immediately after `fetch` resolves, then `res.json()` is awaited outside the timed section. Fetch can resolve after headers while the response body is still arriving. A stalled body can therefore hold an authentication refresh, outbox operation or cloud command indefinitely. Single-flight workers and `withSyncPaused` can also remain blocked waiting for that request.

Keep the timeout active through body consumption and validation, mapping body aborts to a retryable network failure.

### 11. P2 — Recurring form retries reuse an operation id after the payload changes

Source: `web/src/routes/RecurringPanel.tsx:137` and `:164`.

The recurring editor creates one operation id for the lifetime of the form. If the first submission commits but its response is lost, changing any field and retrying sends different content with the old id. The Worker correctly rejects it as OPERATION_REUSED, but pressing Save again cannot recover because the form never renews the id. Creates additionally need to reconcile an already-created recurring id.

Bind retry ids to an immutable submission snapshot and reconcile ambiguous successful creates before switching to an update. The expense editor already has more complete handling for this class of failure.

### 12. P2 — Web attachments discard the readable width of tall receipts

Source: `web/src/receipts/process.ts:114`; compare `src/data/receiptFiles.ts` (`receiptTargetSize`).

The web shrinks every attachment to a 2,000-pixel long edge. A 1080×5500 scrolling receipt becomes approximately 393×2000, then gets JPEG-compressed. The mobile path preserves the short edge for tall receipts, and web OCR reads a separate higher-resolution image. Thus recognition can succeed while the saved attachment other members receive is difficult to read.

Share a tested dimension policy between mobile and web, preserving a legible short edge within byte and pixel limits.

### 13. P2 — Mobile expense history renders every row without virtualization

Sources: `src/features/expenses/ExpenseList.tsx:183`, `src/features/groups/GroupScreen.tsx:323`.

All matching expenses become native views inside the screen's scrolling container. There is no visible-history pagination or virtualized list. Every sync refresh can rebuild a growing row tree, including formatting, participant lookup and animation wrappers. Long-lived household groups and CSV imports make the cost grow with the entire history on mobile devices.

Use a virtualized scrolling owner with stable memoized rows, moving the dashboard/filter content into its header. Measure a realistic large group on a lower-end Android device; the current review establishes the unbounded render path, not a measured device latency.

### 14. P3 — Remote kill switches refresh only when the client starts

Sources: `src/features/app/AppData.tsx:104`, `web/src/main.tsx:26`.

The app fetches configuration on provider initialization and the web on initial boot. Foreground/reconnect callbacks resume sync but do not refresh the configuration. A long-running app process or browser tab keeps using a feature after the operator turns it off until the client is restarted/reloaded. This also delays the mobile minimum-version gate.

Refresh on foreground/reconnect and at a bounded interval, retaining the current cached-off behavior during outages.

### 15. P3 — Support diagnostics report successful sync when operations failed

Sources: `src/features/app/AppData.tsx:185`, `src/data/sync.ts` (`PassResult`), `src/data/syncStatus.ts`.

The sync worker resolves with a result containing failed and waiting counts for normal transport/rejection failures. AppData ignores the result and records `ok` unless the promise throws. Support information can therefore say the last sync succeeded while entries are offline or need attention. The same unqualified success is recorded after the photo-worker trigger.

Derive the diagnostic outcome from operation results, distinguishing completed, pending/offline and failed states. Do not change individual expense badges, which already expose their own state.

### 16. P3 — Web startup eagerly loads the full translation tables

Sources: `web/src/i18n/index.ts:3`, `src/i18n/core.ts`, production build output.

The web imports its translation JSON and the shared translation table at startup. The measured i18n chunk is 519.47 kB minified (119.71 kB gzip), alongside a 351.03 kB entry chunk (115.69 kB gzip). The translation payload loads even for English and contributes to initial mobile-browser download and parse cost. Vite emitted a chunk-size warning.

Split translation data by selected language and load it before rendering translated content, with an explicit language-switch loading state. Measure total startup cost after the change.

### 17. P2 — Locked dependency graphs contain known security advisories

Sources: app `pnpm-lock.yaml` and `worker/pnpm-lock.yaml`; live `pnpm audit --prod --json` on 2026-11-04.

The app audit reports 18 vulnerable dependency instances (7 high, 7 moderate, 4 low). The Worker audit reports 8 (4 high, 4 moderate). The web production audit reports zero. These are advisory/graph results, not 26 demonstrated application exploits.

Important paths:

- App: `expo > @expo/cli > node-forge@1.4.0`, with multiple cryptography/DoS advisories; for example [PEM parsing denial of service](https://github.com/advisories/GHSA-7wch-p9px-956x), fixed in 1.4.1 for that particular advisory.
- App: `expo > @expo/cli > zod@3.25.76`, flagged for [validation memory exhaustion](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
- App: Sentry bundler and Expo Router/test-library transitive paths contain flagged `glob` and `minimatch` versions.
- Worker: `@sentry/cloudflare > wrangler > miniflare > undici@7.29.1`, with eight advisories; for example [excessive content-encoding denial of service](https://github.com/advisories/GHSA-xjj6-f33q-929c), fixed in 7.30.1.

Most reported paths are CLI, bundler or local Worker-emulation tools pulled through production dependencies. Production runtime reachability was not demonstrated. Update through SDK-compatible upstream releases or narrowly reviewed overrides, and separately assess developer/CI exposure. Do not blindly upgrade Zod across its major-version API boundary. The audit did not cover all development dependencies or the admin UI.

## Validation and limits

- App: `pnpm exec expo lint` passed; `pnpm exec tsc --noEmit` passed.
- App tests: 8 Node tests passed; 171 Jest suites passed, with 2,129 tests passed and 1 skipped.
- Web: `pnpm run build` passed, including its typecheck; 46 test files / 368 tests passed. The project defines no standalone lint script.
- Worker: typecheck passed; 43 test files / 523 tests passed.
- Live production-dependency audits completed for app, web and Worker; results and their reachability limits are listed in finding 17.
- Targeted checks reproduced negative-refund conversion, the email-enrollment session-expired event, the deletion/cancellation interleaving and CSP rejection of iframe report styles.
- Browser CSP verification used local intercepted content under the relevant policy, without contacting production.
- Node in this environment is 22.22.2, below the app's declared >=24.12 engine. Successful checks here do not replace validation on the supported release toolchain.
- No Android/iOS binary was built, no real push was delivered, no full cross-browser end-to-end suite or manual assistive-technology audit was run, and production settings/credentials/backups were not inspected. The admin UI was not reviewed comprehensively.
- Existing CSRF, HttpOnly cookies, expected-account checks, bound SQL parameters, idempotency/revision checks, receipt hash/size checks, CSV formula escaping and HTML escaping were inspected. These controls do not establish that the system is vulnerability-free.

Recommended order: payment destination isolation, native logout revocation and deletion cancellation safety first; then authentication UX, pending-request completeness and receipt durability; then the remaining correctness, performance and operational findings.
