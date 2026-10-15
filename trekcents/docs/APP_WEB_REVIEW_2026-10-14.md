# MoniSplit app, web, and API review — October 14, 2026

Reviewed baseline: `94f79c1e215b017accd068272b2fd8e8efd0b65f`.

**Assessment:** the core accounting and sync implementation has substantial automated coverage, and the main browser flows work. Fix the approval-policy race before treating approval as a dependable consent boundary. Hold the experimental import and multiple-payer rollout until the related findings below are resolved. Seven defects were confirmed: one P1 and six P2.

P1 means a high-priority consent or integrity failure. P2 means a functional, data-quality, rollout, or accessibility defect. MoniSplit records obligations; these findings do not demonstrate movement of bank funds.

This review added documentation and evidence only. It did not fix or deploy product code. During the review, other work began changing `expenseFilter.ts`, `ExpenseList.tsx`, and web `Group.tsx`. Those edits were preserved. Baseline test results below precede that concurrent work and do not certify its final state. The filter defect remained present in the changes inspected during the review.

## Confirmed findings

### R01 — P1: Enabling approval does not invalidate an edit already authorized under the old policy

Location: [worker/src/membership.ts:642](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:642).

Expense writes use the group's change sequence to detect concurrent changes to their authorization inputs. `setApprovalRequired` updates the policy without advancing that sequence. An editor can read approval as off, then commit an edit after the owner successfully enables approval. The write does not retry under the new policy.

**Confirmed reproduction:** create an expense outside creator grace; start another member's update from ₹120 to ₹240; commit the owner's approval toggle immediately before the update's batch. The update succeeds at revision 2, the group requires approval, and no approval request exists. A diagnostic uses the actual handlers and D1, with a deterministic interleaving at the write boundary.

**Fix:** serialize approval-policy changes through the same group token as ledger and membership writes. Publish the updated group configuration to readers too. Add a secure-behavior regression test for the interleaving above, including deletion and retroactive participant changes.

### R02 — P2: Moving a secondary payer's joining date can invalidate a saved expense

Location: [worker/src/groups.ts:158](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:158).

The payer-date invariant checks only the `payer_participant_id` column. With multiple payers, that column names the largest contributor; the other contributors live in `payerContributions` and escape this check.

**Confirmed reproduction:** A contributes ₹80 and B ₹40 to a February 1 expense. Changing B's joining date to March 1 succeeds. The saved expense then fails the normal expense validator with `PAYER_BEFORE_JOIN`. Subsequent edits or restoration can fail even though the date change was accepted. This path requires `advancedSplits`, currently accepted in staging and disabled by default in production.

**Fix:** check every positive payer contribution when moving a participant's effective start date. Keep this invariant independent of whether the group's ordinary changes require approval.

### R03 — P2: Splitwise imports discard valid rows containing explicit zero balances

Location: [src/import/splitwise.ts:108](/Users/dchavali/GitHub/trekcents/trekcents/src/import/splitwise.ts:108).

Net columns use the positive-expense amount parser. An explicit `0` or `0.00` fails that parser, although an empty cell is accepted as zero. A person who did not participate in a purchase can therefore make the whole expense disappear from the import preview.

**Confirmed reproduction:** a $60 dinner with Alice `30.00`, Bob `-30.00`, and Carol `0.00` produces zero importable rows and `BAD_NETS`. This is an ordinary balanced row.

**Fix:** parse signed net amounts with an explicit zero case, keeping currency precision and size limits. Add fixtures for zero-valued nonparticipants, including zero-decimal currencies. The import feature is off by default in production.

### R04 — P2: Two legitimate identical purchases collapse into one imported expense

Locations: [fingerprint construction](/Users/dchavali/GitHub/trekcents/trekcents/src/import/splitwise.ts:115), [import conflict handling](/Users/dchavali/GitHub/trekcents/trekcents/web/src/routes/SplitwiseImportPanel.tsx:73).

The deterministic expense ID hashes only row values. Two actual purchases with the same date, description, amount, category, currency, and people get the same ID. The first is imported; the second conflicts and is counted as a duplicate. This makes the imported spending and balances incomplete.

**Confirmed reproduction:** a CSV containing two separate $10 coffee rows yields two valid drafts with one shared expense ID. The existing import loop treats the resulting server conflict as a duplicate.

**Fix:** preserve multiplicity within one export, for example with a stable ordinal among identical rows or a source expense ID when available. Re-import idempotency must still work. Show enough preview detail for users to distinguish skipped rows from repeated purchases. The import feature is off by default in production.

### R05 — P2: Web ignores the independent multiple-payer and itemization switches

Locations: [multiple payers](/Users/dchavali/GitHub/trekcents/trekcents/web/src/routes/ExpenseDialog.tsx:107), [itemization](/Users/dchavali/GitHub/trekcents/trekcents/web/src/routes/ExpenseDialog.tsx:247).

The web form exposes both “Several people” and “By item” whenever `advancedSplits` is enabled. It never consults `multiplePayers` or `receiptItemization` for those choices. Switching either feature off while retaining exact/percentage/weighted splits therefore leaves the web feature usable. Mobile has the separate gates.

**Confirmed reproduction:** render the real web dialog with only `advancedSplits` enabled. Both options remain present. This also defeats remote switch-off of either individual feature after the kill list is loaded.

**Fix:** require the corresponding independent flag when offering a new flow. Preserve the ability to read existing expenses and deliberately handle edits to already-saved advanced shapes. Add web gate tests; the current itemization test itself enables only `advancedSplits`, reinforcing the wrong contract.

### R06 — P2: “With” filtering includes automatic expenses a person never shared

Location: [src/domain/expenseFilter.ts, namedInSplit](/Users/dchavali/GitHub/trekcents/trekcents/src/domain/expenseFilter.ts:44). Baseline location: line 26.

`AUTO_ELIGIBLE` returns no involvement facts, which the filter treats as an unconditional match. Automatic splits depend on joining and leaving dates, so they do not include every person in the group.

**Confirmed reproduction:** B joins March 1. A February 1 automatic expense allocates entirely to A, but filtering “With B” still includes it. Both clients build involvement facts using this helper. A participant who left also matches later automatic expenses they do not share.

**Fix:** compute involvement from the same date-aware allocation membership used by balances, retaining every payer as involved. Cache that membership during list preparation if needed. The diagnostic compares the actual allocator with the actual filter.

### R07 — P2: Narrow screens with large text can hide an expense's identity and photo control

Location: [web/src/styles.css:126](/Users/dchavali/GitHub/trekcents/trekcents/web/src/styles.css:126).

The expense row reserves a nonshrinking area for Edit and the amount. Its description/date/receipt area can shrink to zero width and is clipped with `overflow: hidden`.

**Confirmed browser reproduction:** at 320 pixels and the app's supported 150% text setting, a ₹1,23,456.78 expense has a **zero-pixel-wide** description area. The user sees Edit and the amount, while the title, date, payer, and View photo button disappear. At default text size those details are already severely truncated. The browser's axe check reports no violations, so that check alone does not establish usable layout.

**Fix:** use a narrow-screen row layout that gives the description and receipt action their own width, with the amount/actions on another line. Adjust the fixed-height virtualization calculation if row heights change. Test control hit areas and visible content, not just page overflow or vertical button bounds.

Evidence: [cropped expense row](/Users/dchavali/GitHub/trekcents/trekcents/docs/review-2026-10-14/evidence/web-expense-row-320-large.png), [full narrow screen](/Users/dchavali/GitHub/trekcents/trekcents/docs/review-2026-10-14/evidence/web-group-320-large.png), and `browser-diagnostics.log`.

## Assessment across other aspects

| Area | Assessment and remaining work |
| --- | --- |
| Accounting | Integer minor units, exact FX multiplication, deterministic remainder allocation, shared validators, and fail-closed handling of unknown split modes are sound foundations. Existing accounting tests pass. R02 and import R03/R04 need additional boundary fixtures. |
| Sync and offline behavior | SQLite overlays, a persistent outbox, operation idempotency, revision conflicts, and request-specific approval reconciliation have meaningful coverage. Three real mobile-client/API integration scenarios pass, including queued edits and approval outcomes. This does not prove native crash durability or airplane-mode behavior on a phone. |
| Authorization and account security | Bearer generation checks, hashed device secrets/codes, cookie sessions, CSRF/origin guards, role checks, and atomic approval application are present. Prior repayment/recovery fixes are covered by passing regressions. R01 remains a consent-boundary failure. |
| Abuse resistance | Registration, auth, invite, and upload limits exist. Previously documented gaps remain: the global Google start budget can be exhausted, and ordinary expense writes lack a per-account mutation budget. Confirmed from source; no live load or abuse testing was performed. |
| Privacy and receipts | Native credentials use SecureStore. Diagnostics minimize user data. CSV cells protect against formula execution. Receipt capabilities expire and recheck membership; photos are re-encoded. Browser receipt bytes exist only in memory, so reload/closure before upload or approval completion loses them; make that limitation clear to users. |
| Visual design | Shared colors, typography hierarchy, accessible contrast checks, dark mode, visible focus, and ample main buttons give the product a consistent base. The group page is long: membership administration comes before the expense list, especially costly on small screens. Move less frequent administration behind an explicit control. This is an observed design improvement, separate from R07. |
| Accessibility | Existing 320px light/dark scenarios and the additional 150% check have no axe violations. R07 shows why visual inspection is also necessary. VoiceOver, TalkBack, native maximum OS text size, switch control, and tutorial captions were not validated. |
| Mobile performance | The host SQLite scale test passes for 1,000 expenses/20 participants. The phone expense list maps every row within a scroll view, and live refreshes reload several datasets. Native render, memory, and battery cost remain unmeasured; virtualize/profile before relying on the host result as a phone performance claim. |
| Web performance | Production build passes and routes are split into chunks. Expense rows are virtualized. The i18n chunk is about 279 kB uncompressed / 59 kB gzip; measure actual startup on a slow phone before changing it. Web recurring-template administration is absent even though staging build flags include recurring expenses. |
| Localization | English/Hindi/Telugu infrastructure and automated coverage exist. Human translation quality, font rendering, and the new feature flows still need native-speaker review. Browser visual inspection here used English. |
| Website metadata | The entry HTML has a generic title and no description or favicon link. Add public-page metadata if discovery/link previews matter. This is lower priority than ledger correctness. |
| Release and operations | Production schema-changing flags are off; staging enables them. Local build scripts, migrations, CI, and smoke tests exist. The deploy script runs Worker tests before building the web assets those tests depend on; clean-checkout deploy reproducibility should be checked. Physical-device QA and backup/restore drills remain unverified. Publishing notes also retain outdated claims about iOS OCR and “fewest” transfers; reconcile them with the current implementation before store submission. |

## Dependency security

Fresh npm checks were run with the user's explicit approval. Web and Worker each report **zero advisories**. The mobile dependency tree reports **56 affected package entries: 51 high and 5 moderate**. These are propagated dependency entries, not 56 independent vulnerabilities.

They trace to three underlying advisories: [braces recursion denial of service](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), [node-forge signature verification](https://github.com/advisories/GHSA-86w9-cpqp-85rv), and [sprintf-js precision denial of service](https://github.com/advisories/GHSA-hp3w-g68c-fv3c). Installed versions are 3.0.3, 1.4.0, and 1.0.3 respectively. The inspected Android and iOS export source maps contain none of these packages, nor `micromatch`; evidence points to build/test tooling exposure rather than demonstrated shipped-app exposure.

Keep this as dependency maintenance work. Select SDK-compatible fixes after checking the relevant upstream support; the audit's suggested major downgrades are not an implementation plan. Package absence from these JavaScript source maps is a bounded reachability check, not a complete supply-chain certification.

## Validation and limits

| Check | Result |
| --- | --- |
| Mobile typecheck and lint | Passed on baseline |
| Mobile Node tests | 8 passed |
| Mobile Jest tests | 91 suites / 847 tests passed with `--maxWorkers=2` |
| Web typecheck/build | Passed on baseline |
| Web unit/component tests | 22 suites / 177 tests passed with `--maxWorkers=1` |
| Worker typecheck | Passed |
| Worker tests | Final run: 28 suites / 293 tests passed, comprising 291 existing tests plus 2 temporary review diagnostics. An earlier single timeout also passed in isolation. |
| Chromium integration/layout | All 5 existing scenarios passed |
| Additional browser visual diagnostic | Passed execution; confirmed R07, saved screenshots, and found no axe violations |
| Mobile-to-Worker integration | All 3 scenarios passed |
| Targeted diagnostics | 2 Worker, 3 domain, and 1 web diagnostic passed while asserting the observed defects |
| Android/iOS JavaScript export | Both passed; native compilation was not performed |

Initial mobile/web timeouts disappeared when worker counts were bounded. The Worker runtime also needed local socket access outside the filesystem sandbox. These environmental failures are retained in evidence rather than counted as product defects.

Diagnostic scripts are retained as `.txt` under [review evidence](/Users/dchavali/GitHub/trekcents/trekcents/docs/review-2026-10-14/evidence) so assertions of defective behavior do not become normal passing regression tests. Screenshots use a synthetic local account and temporary D1/R2 state.

No physical iOS/Android execution, native build, Firefox/WebKit run, real email/Google provider flow, production deployment/configuration verification, penetration test, cloud load test, or backup restoration was performed. Simulator inspection was unavailable within the sandbox. Test and build results apply to the checkout as it existed when each command ran; concurrent filter work requires its own final validation.

## Recommended order

1. Close R01 and add a concurrency regression.
2. Fix R02 before enabling multiple payers for users.
3. Fix R03–R05 before widening experimental web rollout.
4. Fix R06/R07, then run native large-text/screen-reader QA and cross-browser checks.
5. Triage the tooling advisories, verify clean-checkout deploy order, and update release/support documentation.
