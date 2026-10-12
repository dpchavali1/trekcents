# App, web, and shared API security review — 2026-10-12

Reviewed checkout: `27c1862`. Product code was not changed. This is a source review with local tests, dependency audits, and a fresh Android JavaScript export. It is not a production penetration test or a guarantee that every vulnerability has been found.

## Result

There are **13 actionable findings: nine P1 and four P2**. Eight P1 findings affect the shared backend and therefore both mobile and web clients. The ninth concerns mobile app-lock presentation and requires physical-device verification. Ten local Worker diagnostic tests reproduce the backend issues and the public OAuth flow resource gap; two mobile tests reproduce the underlying rendering/snapshot conditions.

P1 means high remediation priority given ledger integrity, authorization, or private-data exposure. P2 means a meaningful exposure with narrower impact or additional prerequisites. These are review priorities, not CVSS scores. The app records debts and repayments; the financial findings change accounting records and membership, rather than transferring bank funds.

| ID | Priority | Finding | Evidence |
| --- | --- | --- | --- |
| S01 | P1 | Claimed repayments bypass receiver confirmation and the departure balance guard | Local API reproduction |
| S02 | P1 | Restoring an expense bypasses required approvals | Local API reproduction |
| S03 | P1 | Account merge can strand debt and let the recovered identity leave | Local API reproduction |
| S04 | P1 | Participant approval remains valid after its financial effect changes | Local API reproduction |
| S05 | P1 | A cancelled request can still commit its approved mutation | Deterministic local race |
| S06 | P1 | Demoted/revoked owners can finish participant-claim actions | Two deterministic local races |
| S07 | P1 | An old removal request can revoke the group's only owner | Local API reproduction |
| S08 | P1 | Creator grace permits deletion after a repayment | Local API reproduction |
| S09 | P1 | Private native sheets remain visible while the app-lock cover is active | Rendering condition reproduced; device behavior unverified |
| S10 | P2 | iOS share extension exposes group metadata without app authentication | Snapshot condition reproduced; Swift source review |
| S11 | P2 | Public Google auth-flow creation has no application rate limit | Local flow-creation reproduction |
| S12 | P2 | Vulnerable URI decoder is included in the Android bundle | Audit and bundle reachability |
| S13 | P2 | Worker development/deployment dependencies contain critical/high advisories | Audit; production exploit not demonstrated |

## Findings

### S01 — Repayments can manufacture a zero balance without the receiver agreeing

Location: [expense creation](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/expenses.ts:105), [departure handling](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:201).

An editor can submit a valid repayment-shaped expense through `v2CreateExpense`. The server validates its accounting shape and membership, but does not require the recipient to confirm receipt before the entry affects balances. The departure check then trusts the resulting zero balance. This conflicts with the documented receiver-confirmation requirement in the [membership plan](/Users/dchavali/GitHub/trekcents/trekcents/docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md:42).

**Reproduction:** Alice pays 30,000 minor INR units split three ways. Bob owes 10,000 and initially gets `BALANCE_NOT_ZERO` when leaving. Bob creates a repayment from himself to Alice for 10,000. No approval request exists; Bob's balance becomes zero and leaving succeeds. No real payment or recipient action is required.

**Fix:** Keep claimed payments pending until the receiver confirms them server-side. Only confirmed payments should enter the ledger used by departure and settlement checks. Enforce this on every API path that can create repayment entries, including imports and membership adjustments where applicable.

### S02 — Restore bypasses the approval policy

Location: [restoreExpense](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/expenses.ts:220).

Restoration checks write access, revisions, and expense validity, but does not enforce approval. An editor can reverse an approved deletion and reintroduce other members' debts even with group approval enabled.

**Reproduction:** With approval required, Alice proposes deletion of the shared expense and Bob and Carol approve. Bob's balance becomes zero. Bob calls `v2RestoreExpense` with the deleted expense's current revision; restoration succeeds and his balance becomes −10,000. The request list contains only the earlier deletion request.

**Fix:** Require an approval request for restoration whenever the restored entry affects other members. Bind consent to the exact restored values and current financial effects, and commit it with the request's final status.

### S03 — Recovery merge bypasses the debt-preserving identity rules

Location: [shared-group claim handling](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/merge.ts:64), [shared access deletion](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/merge.ts:74).

When both accounts already belong to a group, the merge clears the source account's participant claim and drops its access row, while the destination membership wins. It does not check the debt associated with the discarded claim. The same merge helper is used by recovery and web linking. This bypasses the balance checks imposed on ordinary identity unlinking.

**Reproduction:** Bob owes 10,000 as participant pB. A second account Bob controls belongs to the same group as pD with zero balance. Bob recovers into that account using its recovery code. pB is left unclaimed with its debt still present, and the recovered account can leave based on pD's zero balance. The test uses the server recovery-code creator directly for setup; code theft is not assumed.

**Fix:** Reconcile both memberships and claims before merging, preserving obligations and role invariants. Block or require an explicit consent workflow for shared-group merges that would abandon nonzero balances. Apply the same rules to recovery and linking, atomically with credential and membership updates.

### S04 — Participant-change consent is not bound to the monetary effect shown to voters

Location: [participantImpact binding](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/approvals.ts:92).

The participant-change binding includes expense IDs, before/after split participant IDs, and voters. It omits expense amounts and revisions, despite displaying monetary effects in the request review. An expense can change substantially while the old participant request remains valid.

**Reproduction:** Bob requests a later joining date that removes him from an automatic split. The review shows a balance improvement of 7,500, and Alice approves. A separate expense update, approved through the normal workflow, raises its amount 100-fold. Carol's final vote on the original participant request still approves it, now eliminating 750,000 of Bob's debt using the original reviewed effect.

**Fix:** Bind the exact affected expense revisions and relevant fields, computed monetary effects, and current voters. Reject or refresh pending consent when those values change. Check the binding against the state protected by the final write transaction.

### S05 — Request cancellation and expense application are not atomic

Location: [approved mutation dispatch](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:309), [later status update](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:328).

Expense and participant commands commit in their own database batch before the finalizer marks the request approved in a separate batch. A cancellation between reading request readiness and the child command's write does not prevent that child mutation from committing.

**Reproduction:** Prepare a fully voted pending expense update, then use the existing local `raceBeforeWrite` helper to cancel it immediately before the child expense batch. The final request remains `cancelled`, but the expense amount doubles. The test directly sets votes to prepare the ready state; it deterministically exercises the real finalization code and transaction boundary, rather than measuring a live network race.

**Fix:** Commit the mutation, pending-request guard, vote/expiry checks, operation record, audit event, and approved status in one transaction. A cancelled or otherwise invalid request must abort the mutation itself. Cover expense deletion/update and participant changes through the shared finalizer.

### S06 — Owner claim actions do not guard the acting owner's access at commit

Location: [applyLink write batch](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:277), [setLink](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:329), [resolveClaim](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:346).

Owner authorization is re-read at the beginning of an attempt, but the batch guards the target membership and participants without guarding the actor's owner access revision. Ownership transfer can change only access rows, leaving the group sequence used by this mutation unchanged.

**Reproductions:** (1) Alice begins an owner-only reassignment. Bob accepts ownership transfer before its write. Alice is now an editor, but her reassignment succeeds. (2) Alice first unlinks her own zero-balance participant; she begins approval of a pending claim. Bob accepts ownership and revokes Alice before the write. Because that revocation touches no linked participant/feed row, the claim approval still commits despite Alice being revoked. Both interleavings use the local race helper.

**Fix:** Capture and guard the actor's live owner access revision in the same batch as each mutation. Cover assignments, approving/rejecting claims, and early/no-op operation records. Retry should reauthorize against fresh access.

### S07 — Pending removal can delete the only owner after ownership changes

Location: [REMOVAL finalization](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:340).

The finalizer rechecks the target link, balance, and live adjustment participants, but does not revalidate owner roles or the last-owner invariant. A request valid when proposed can become invalid after ownership transfer.

**Reproduction:** Alice proposes Bob's removal while he is an editor with a balance. Ownership then transfers to Bob, making him the only owner and Alice an editor. Bob approves the old removal request. The request succeeds and the group has zero live owners. This requires Bob's approval; it is an invariant failure rather than silent removal by an arbitrary outsider.

**Fix:** Revalidate requester authority, target role, and the surviving-owner invariant during finalization. Guard the relevant access revisions in the transaction and mark obsolete requests stale when ownership changes.

### S08 — Creator grace ignores subsequent repayments

Location: [assertNoApprovalNeeded](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/approvals.ts:151).

The creator gets a blanket ten-minute bypass based only on identity and creation time. The documented grace condition also requires that nobody has acknowledged or settled against the entry. Subsequent settlement does not end the bypass.

**Reproduction:** With approval enabled, Bob's 10,000 debt is reduced to zero by a repayment entry. Alice deletes the original shared expense within the grace window without consent. Bob's balance becomes +10,000. The test demonstrates a ledger mutation after a repayment was recorded; it does not establish that a bank payment happened.

**Fix:** End grace when the entry has been acknowledged or settled against, with those checks protected at commit. Alternatively, require consent for balance-changing deletion/editing once a shared entry is posted. Fixing repayment confirmation alone does not address this deletion path.

### S09 — A view-based app-lock cover does not suppress native modals

Location: [children stay mounted](/Users/dchavali/GitHub/trekcents/trekcents/src/security/AppLockGate.tsx:73), [lock cover](/Users/dchavali/GitHub/trekcents/trekcents/src/security/AppLockGate.tsx:77), [Sheet native Modal](/Users/dchavali/GitHub/trekcents/trekcents/src/components/Sheet.tsx:33).

The lock overlays an ordinary view while private child UI stays mounted. `Sheet` uses a React Native native `Modal` whose visibility does not consult lock state. React Native documents Modal as presenting above the enclosing view; the installed Android implementation uses a separate dialog surface. This creates a likely privacy bypass when the app resumes with a private sheet open. [React Native Modal documentation](https://reactnative.dev/docs/0.86/modal).

**Evidence and limit:** With app lock enabled and mocked authentication denied, the local UI test renders both the lock screen and the private Modal with `visible=true`. It proves the visibility condition, not physical-device z-order, touch behavior, or a complete biometric bypass. Verify signed Android and iOS builds with expense, receipt, and settings sheets open, background/resume, and failed/cancelled authentication.

**Fix:** Suppress every private native surface while locked, or present the lock within a native surface that covers them. Add background privacy shielding before app-switcher capture. Ensure the fix keeps private modal contents inaccessible to touch and accessibility services until authentication succeeds.

### S10 — The iOS share extension discloses group names while the main app is locked

Location: [ShareSnapshotSync](/Users/dchavali/GitHub/trekcents/trekcents/src/features/sharing/ShareSnapshotSync.tsx:12), [extension picker](/Users/dchavali/GitHub/trekcents/trekcents/plugins/share-extension/ShareView.swift:42), [ShareStore](/Users/dchavali/GitHub/trekcents/trekcents/plugins/share-extension/ShareStore.swift).

The snapshot contains private writable-group names and currencies, is published without consulting app-lock state, and can remain available for up to 30 days. The extension reads and displays it without authenticating. Someone using an unlocked phone can open the extension from another app and view those names despite the main app lock.

**Evidence and limit:** The local test confirms a group named `Trip` is published while authentication is denied and the lock cover is present. Swift source confirms display without a local-authentication gate. Physical iOS interaction was not tested. The main app still gates the later expense-import review; this finding concerns metadata disclosure.

**Fix:** Carry the app-lock policy into the extension and require authentication before revealing metadata, or suppress the snapshot whenever that policy requires privacy. Define how enabling lock invalidates an already published snapshot.

### S11 — Public OAuth starts can create unlimited database flow records

Location: [startGoogle](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/google.ts:58), [public auth routes](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/routes.ts:24), [cleanup](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/cleanup.ts).

Every unauthenticated Google start creates an `auth_flows` record without an application rate limit. Expired rows are retained through the cleanup grace period and daily schedule. This permits database/write-resource abuse when Google authentication is configured. Authentication and invite paths elsewhere already have useful budgets, but many authenticated expense, approval, category, and push mutations also lack explicit per-account budgets.

**Reproduction:** Call the flow creator 65 times against the local test environment; all 65 records are inserted. No production flood was performed. Cloudflare account-level WAF/rate controls could reduce exposure, but deployed controls were not inspected.

**Fix:** Bound public flow starts by client IP and overall capacity, shorten obsolete-flow retention, and add appropriate account/IP mutation budgets and storage quotas. Preserve idempotent retries without charging them as fresh mutations unnecessarily.

### S12 — The Android bundle contains an affected URI decoder

The app audit identifies `decode-uri-component@0.2.2`. A fresh Android JavaScript export contains its implementation, `query-string/index.js`, and both React Navigation's default URL parser and Expo Router's fork. The default parser calls query-string parsing, which invokes the affected decoder. However, this app's Expo Router linking configuration selects the fork, whose query parsing uses URL search parameters instead. Inclusion of the affected code is confirmed; an active route from a hostile incoming link to that decoder is not established. The maintainer advisory describes denial of service from malformed percent-encoded input and lists 0.5.0 as patched. [Maintainer advisory](https://github.com/SamVerschueren/decode-uri-component/security/advisories/GHSA-vcc3-ghjq-m6fr).

**Evidence and limit:** See [bundle source-map matches](/Users/dchavali/GitHub/trekcents/trekcents/docs/security-review-2026-10-12/evidence/android-bundle-reachability.txt) and the app audit. No malicious payload was run to freeze a device, and this is a dependency-remediation finding rather than a demonstrated app denial of service. iOS bundle inclusion was not independently checked.

**Fix:** Upgrade the parent dependency through an Expo SDK 57-compatible path or use a verified compatible patch. Validate module-format compatibility, deep-link behavior, and both release bundles. Do not blindly apply the audit's proposed Router/SDK major upgrade.

The app production audit reports 57 affected package entries (49 high, eight moderate), propagated from four direct advisory roots. The other roots are `braces@3.0.3`, `node-forge@1.4.0`, and `sprintf-js@1.0.3`; they were absent from this Android bundle and should be treated as build/tooling exposures unless another shipped path is established. Counts are affected-package entries, not 57 unique exploits.

### S13 — Worker tooling dependencies need a coordinated security update

The Worker audit reports eight affected package entries: two critical, five high, and one moderate. Every affected lockfile entry is a development dependency; this does not establish public production Worker code execution.

| Installed dependency | Relevant exposure | Qualification |
| --- | --- | --- |
| `tinypool@1.1.1` | Prototype-pollution gadgets leading to worker code execution | Requires prior prototype pollution and applicable caller options; that chain was not demonstrated here |
| `vitest@3.2.7` / `@vitest/mocker` | Redirect-mock file-read/path-traversal advisory | Test/development process exposure |
| `wrangler@4.35.0` | Command injection in `wrangler pages deploy` | This repository uses `wrangler deploy`; the specific vulnerable command path was not demonstrated |
| `sharp@0.33.5` | Inherited image-library advisories | Tooling/image-input exposure; not the receipt Worker runtime |
| `ws@8.18.0` | Memory disclosure and exhaustion advisories | Tooling WebSocket exposure |

The tinypool maintainer describes the prerequisites and a patched 2.1.2; Cloudflare identifies Wrangler 4.59.1 as the fix for the cited Pages deployment issue. Additional advisory identifiers and ranges are preserved in the audit JSON. [Tinypool maintainer advisory](https://github.com/tinylibs/tinypool/security/advisories/GHSA-85c8-ppgw-ccpr), [Cloudflare maintainer advisory](https://github.com/cloudflare/workers-sdk/security/advisories/GHSA-36p8-mvp6-cv38).

**Fix:** Upgrade the Cloudflare test pool, Vitest, and Wrangler as a compatible set, then rerun local Worker and browser suites. Update transitive image/WebSocket dependencies through supported parent versions. Keep untrusted test/development processes away from deployment credentials. Audit-provided versions can require major upgrades and should not be force-installed without compatibility checks.

## Other hardening and verification work

These are follow-ups rather than additional demonstrated exploits:

- Short numeric recovery/link codes are hashed without a secret. If those database rows leak, their small search space permits offline guessing. Consider a domain-separated server-keyed HMAC while preserving existing expiry, single-use behavior, and online account/IP limits.
- Receipt uploads have useful byte-size, hash, ownership, and capability checks, but JPEG recognition checks only the initial magic bytes. A custom client can bypass client re-encoding. Validate decodability and pixel dimensions, and enforce metadata stripping server-side if the privacy guarantee depends on it.
- Pending share inputs expire logically after 24 hours, but physical deletion depends on a later inbox scan. Extension-side expiry cleanup and accurate retention wording would reduce files lingering when the main app is not opened.
- Verify release-device app-switcher snapshots, screen capture policy, local database/receipt backup behavior, and iOS App Group file protection. No physical-device, rooted-device, or backup extraction testing was performed.
- Confirm deployed edge rate controls, headers on dynamic HTML routes, secret rotation, D1/R2 access policies, and that production cannot enable mock web authentication. Repository configuration alone cannot establish deployed settings.

## Controls checked

The review covered authentication/session handling, OAuth/email/recovery/linking, group authorization and claims, invitations, financial changes and consent, concurrency/idempotency, receipts/capability URLs, uploads and sharing, local persistence, web privacy clearing, injection/SSRF patterns, logging, deployment configuration, and dependency exposure.

Useful protections already present include group-scoped roles, parameterized SQL, strict command allowlists and bounded bodies, server-recomputed money, revision guards, device auth-generation revocation, SecureStore credential handling, hashed high-entropy web sessions, HttpOnly/Secure/SameSite cookies, CSRF and Origin checks, OAuth state/nonce/PKCE and identity validation, single-use bounded recovery/link codes, high-entropy hashed invites, short-lived receipt capabilities with access rechecks, upload byte/hash limits, and private-data clearing on web sign-out/session failure. CSV export handles spreadsheet formula injection. Shared URLs are treated as hints rather than automatically fetched, reducing SSRF exposure. Reviewed UI paths use React text rendering rather than inserting untrusted HTML.

Pattern searches of tracked files and Git history did not identify actual committed backend secrets among the matches inspected; matches included a public Firebase client key and synthetic test keys. This is not a complete secret-discovery guarantee. Local secret files were not copied into the report.

Previously reviewed issues were checked against current code and tests; fixes already present were not reported again as open vulnerabilities. Passing existing suites does not contradict the new findings, because the new diagnostic cases exercise missing invariants.

## Validation and evidence

| Check | Result |
| --- | --- |
| App TypeScript and Expo lint | Passed |
| Mobile existing Node checks / Jest UI tests | 9 / 461 passed |
| Web TypeScript / Vitest | Passed / 150 passed |
| Worker TypeScript / existing Vitest | Passed / 242 passed |
| New Worker diagnostics | 10 passed, asserting the observed insecure outcomes |
| New mobile diagnostics | 2 passed, asserting visibility/snapshot conditions |
| Web production build / Chromium Playwright | Passed / 4 passed |
| Fresh Android JavaScript export | Passed; source map inspected |
| Approved npm vulnerability audits | App: 57 affected entries; web: 0; Worker: 8 |

The existing automated checks total 862 tests, plus 12 diagnostic reproductions and four browser checks. Existing test warnings included React act-environment warnings, jsdom canvas limitations, and workerd request-stream warnings; none failed the suites. Chromium checks cover shared-group join/edit/conflict/revoke, private-page clearing after sign-out/Back, and narrow-screen accessibility/layout. Firefox and WebKit were not run in this review.

Evidence is in [security-review-2026-10-12/evidence](/Users/dchavali/GitHub/trekcents/trekcents/docs/security-review-2026-10-12/evidence). It includes the audit JSON, run logs, bundle source matches, and [Worker diagnostics](/Users/dchavali/GitHub/trekcents/trekcents/docs/security-review-2026-10-12/evidence/worker-reproductions.ts.txt) / [mobile diagnostics](/Users/dchavali/GitHub/trekcents/trekcents/docs/security-review-2026-10-12/evidence/mobile-reproductions.tsx.txt). Diagnostic source is archived as text so CI does not accidentally treat vulnerable behavior as the desired result. To rerun locally, temporarily copy those files to `worker/test/security-audit-reproductions.test.ts` and `tests/ui/security-audit-reproductions.test.tsx`, respectively, and use the repository's Vitest/Jest commands; convert assertions to secure outcomes when implementing fixes.

All exploit tests used disposable local data or mocked native APIs. No production accounts, databases, receipts, or credentials were changed. Native presentation, live deployment settings, production load resistance, and full exploitability of dependency advisories remain outside the demonstrated evidence.

## Recommended remediation order

1. Repair ledger consent and identity preservation: S01–S04 and S08.
2. Make approval finalization and owner authorization atomic: S05–S07.
3. Address the mobile lock surfaces and iOS extension metadata, then verify signed builds: S09–S10.
4. Add resource budgets and complete compatible dependency updates: S11–S13.

Add regression tests for the secure outcomes before considering these findings closed. After fixing the common backend, rerun both app and web flows to verify they present pending payments, stale requests, and rejected identity merges consistently.
