# Project review — November 11, 2026

Baseline: `b726d03` (current working tree). This review covers the Expo app, shared domain/data layers, Cloudflare API and admin handlers, browser app, admin dashboard, iOS share bridge, configuration/plugins, tests, CI and release scripts. It is a broad source review with local validation, not a claim that every line or every device behavior has been exhaustively verified. Earlier review reports and their fix-progress records were checked to avoid repeating resolved findings.

No application source, dependency, native project or deployment was changed. The pre-existing untracked `PNPM_MIGRATION.md` and `docs/review-2026-11-08/` were preserved. Review artifacts are under `docs/review-2026-11-11/`.

## Findings, in priority order

### 1. P1 — Concurrent admin changes can remove every security admin

Locations: `worker/src/admin/admins.ts:37`, `:69–70`, `:84–87`.

The last-security-admin check is a SELECT outside the subsequent write. With exactly two bound, active security admins, A can demote B while B demotes A. Both requests read a count of two, both pass, and both writes commit. The same design affects disabling admins. Refusing self-modification does not protect against this interleaving. No remaining administrator can restore security access through the console.

**Reproduced:** the actual `setAdminRole` handlers, with real migrations and SQLite, leave zero active security admins after a deterministic interleaving immediately before the first UPDATE. This is a handler-level concurrency reproduction, not a live Access/Google session test.

**Recommended fix:** enforce the remaining-security-admin invariant in the same atomic batch as the role/disable change, and recheck the acting admin's live authority there. Use a database constraint/guard or serialized control-row revision with bounded retries. Cover mutually demoting/disabling requests and a mixed demote/disable pair.

### 2. P2 — Admin mutations can commit without their audit or replay record

Locations: `worker/src/admin/maintenance.ts:85–91`; shared wrapper `worker/src/admin/actions.ts:52–54`; other admin mutation handlers follow the same pattern.

The business mutation, hash-chain audit append and idempotency record are separate commits. If an audit append fails, the API returns an error although the action already happened. A process interruption in the same window has the same effect. The hash chain protects the integrity of rows that exist; it cannot detect an action for which no row was written.

**Reproduced:** inject an audit-write failure while calling the real `lockAccount` handler. The promise rejects, but `account_locks` contains the target and both `admin_audit` and `admin_idempotency` remain empty. This can mislead an operator about whether an account is locked and leave an unaudited administrative action.

**Recommended fix:** atomically commit the mutation, audit row and idempotency result in one D1 batch. Prepare the audit tail/hash before the batch and retry the entire operation when the unique chain-tail guard loses a race. Include failure-injection coverage before each boundary. Administrative deletion scheduling needs this guarantee too.

### 3. P2 — Admin deployment does not build the dashboard it publishes

Locations: `scripts/deploy-admin.sh:40–44`, `admin/ui/vite.config.ts:9`, `.gitignore` (`admin/public/app/`), `.github/workflows/ci.yml:68`.

The dashboard is emitted into gitignored `admin/public/app/`, but the deployment script only installs and checks the worker before publishing `admin/public`. A fresh checkout has no dashboard output; a developer's checkout may contain output from an older commit. The clean-tracked-tree check cannot detect either condition. The root support shell links to `/app/`, and reauthentication redirects there, so missing assets break real navigation. CI currently typechecks the admin UI but neither builds it nor runs its tests.

**Evidence:** no dashboard build output is tracked; a local `pnpm -C admin/ui run build` generated the expected HTML and hashed assets. This finding is established from the deploy/build configuration; no deployment was attempted. The existing admin design document tells humans to build manually, but the deployment entry point does not enforce that precondition.

**Recommended fix:** install the app/shared dependency tree and `admin/ui` with frozen lockfiles, run its tests and production build before invoking Wrangler, and assert `/app/index.html` plus its referenced assets exist. Add the build/tests to CI and a post-deploy dashboard smoke check. Add the same pre-migration database backup used by the consumer deploy script.

### 4. P2 — Admin idempotency does not bind a key to the target and request

Location: `worker/src/admin/actions.ts:45–54`; caller behavior: `admin/ui/src/api.ts` (`api.act`).

The wrapper compares only the action string when replaying a key. It never compares the target, desired state or other request fields. A retry with the same key and action but a different account silently returns the first account's successful result. The dashboard's send helper discards successful response bodies, making a future retained-key retry especially misleading. Separately, `fn()` runs before the key is recorded, so two simultaneous calls with the same key can both execute; `INSERT OR REPLACE` does not elect a single winner. The current UI generates a fresh key for every call, so a manual retry after a lost response also receives no replay protection.

**Reproduced:** lock account A with key K, then ask to lock account B with K. The handler succeeds with A's result, while B remains unlocked. The simultaneous-call issue is established by the wrapper's read/execute/record ordering, not a separate concurrency reproduction.

**Recommended fix:** store a canonical request hash, reject mismatched reuse, and commit the unique key with the mutation/audit transaction. Keep one client key per immutable confirmed action through network retries; renew it when the target or payload changes. The consumer `beginOperation`/`recordOperation` design provides an existing pattern.

### 5. P2 — iOS share-container erase failures bypass the cleanup journal

Locations: `modules/monisplit-share/ios/MoniSplitShareModule.swift:65–67`, `src/share/state.ts:171–175`, `src/features/app/switchDeps.ts:33`, `src/data/wipe.ts` (`finishSwitch`).

Native `clearAll` uses `try?` when deleting the App Group directory. The JS wrapper also suppresses rejection from that call. Consequently, an account reset/switch can finish and remove its journal even if a pending shared image/text envelope, group snapshot or owner binding remains on disk. The recently added erase gate cannot catch a failure that both layers turn into success. This is a structured, persistent share store, not merely an expendable rendering cache.

**Reproduced at the JS boundary:** executing the actual `clearShareState` module with a rejecting native bridge still resolves successfully. The Swift `try?` is an additional source-established suppression before JS sees a failure. No physical-device file-permission failure was induced. The ordinary owner-hash checks still protect imports from another account; this finding concerns incomplete erasure and loss of its retry state, not a demonstrated cross-account import bypass.

**Recommended fix:** treat an absent container as success, propagate actual deletion errors from Swift, and translate them into `SwitchCleanupError` so the switch journal and erase gate remain active. Test a rejecting bridge and then retry successfully; include a device check that the App Group files and binding are gone after reset/deletion.

## Improvements beyond the defects

1. **Extend workflow invariants to admin operations.** The consumer code already has optimistic guards, atomic ledger/audit writes, revision checks and request-bound operation hashes. Apply these controls consistently to admin mutations rather than maintaining a weaker second command framework.
2. **Expand admin test coverage in CI.** The dashboard currently has one test file with three formatting tests. Add meaningful integration checks for confirmation submission, retries after lost responses, expired sessions, changing targets during lookups, role changes and the deletion-preview flow. Build it in CI as described above.
3. **Bring browser report-link sharing up to mobile behavior.** `web/src/routes/ExportPanel.tsx` creates a new 30-day link on every copy-with-link action, while the phone reuses a still-live link. Five repeated copies can consume the group's five-link allowance, and clipboard failure can consume an allowance without delivering a link. Keep a validated link for reuse and expose a selectable URL when copying fails. Preserve account scoping and revocation checks.
4. **Harden durable local cleanup bookkeeping.** `src/data/guestLinkStore.ts` writes a token record before updating its cleanup index and suppresses both failures. If the index update fails, cleanup cannot enumerate that saved key. Serialize/index these writes reliably and include an index-write-failure test. Receipt/capture files should also have explicit, tested rules for what a successful erase guarantees.
5. **Keep release evidence current.** `docs/DEVICE_QA_CHECKLIST.md` still contains unchecked membership, approval, recovery, accessibility and translation scenarios. Record build, device, date and outcome for the current release. Browser axe checks and mocked native tests do not establish VoiceOver/TalkBack behavior, actual biometric behavior, iOS extension lifecycle, APNs delivery or Hindi/Telugu wording quality.
6. **Constrain local Jest discovery.** Default test startup stalled on this checkout, which contains substantial generated native build output. Investigate and exclude build/Pods/derived output from discovery or configure narrow roots. The root restriction experiment is recorded in validation; generated-output traversal is a hypothesis until isolated.

## Validation

See `review-2026-11-11/validation.md` for commands and final outcomes. The three admin reproductions use the actual handlers and an in-memory SQLite adapter implementing D1's query interface, with all checked-in migrations. They intentionally assert the defective outcomes and remain outside normal test discovery as a `.txt` artifact.

No production data, connected live accounts or external messages were accessed. No mobile build/install, native device test or authenticated admin browser session was performed. Dependency advisory scanning and a line-by-line audit of generated/vendor code were not performed. No claim of legal or app-store compliance is made.
