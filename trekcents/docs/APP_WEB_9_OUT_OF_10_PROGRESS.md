# App and web 9/10 implementation progress

Source of truth: [APP_WEB_9_OUT_OF_10_PLAN.md](APP_WEB_9_OUT_OF_10_PLAN.md). This record distinguishes code commits, CI, and real-world acceptance evidence. A passing unit test is **not** a device/user-trial result.

Baseline: main `c4a404e` (2026-11-08), including merged financial, sync and authorization hardening PRs #143–#145.

| Plan item | Code and review status | Acceptance evidence still required |
|---|---|---|
| 1. Money, identity, deletion release confidence | Prior integration tests + #143–#145 merged. **Partial** | Section 7 device checklist, exact builds and evidence, check departed-sender/backdated rules |
| 2. Balance freshness | **Partial on this branch**: web Home successful-list timestamp, web Group successful-feed timestamp, offline/stale copy, regression tests | Native Home and Group; pending outbox/photos and conflicts; browser and device interruption scenarios |
| 3. First expense | Not started from this plan | Five moderated trials, invite/sign-in navigation checks |
| 4. Fast expense entry | Existing progressive form; not revalidated | Keyboard, 20-second goal, label/CSV selectors, five trials |
| 5. Capture accuracy | Not measured | Consented redacted >=100-image corpus, held-out accuracy/correction and latency by platform |
| 6. Settlement clarity | Not reviewed from this plan | Payment-state labels, audit actor, partial/duplicate/dispute trials |
| 7. Responsive web | Not audited from this plan | 360/768/1440, 200% zoom, 3-browser E2E + mobile Safari/Chrome |
| 8. Large-account performance | Not profiled | Synthetic 50 groups, 5k expenses/50 participants; p95 measurements |
| 9. Accessibility/languages | Not signed off | VoiceOver/TalkBack, keyboard/large text, Hindi/Telugu reviewer |
| 10. Durable storage ownership | Existing switch/erase protections; migration design pending | Auxiliary-store inventory, owner-safe migration, deletion and restart fault tests |

## This branch: web freshness

- Home shows a last-successful **group list** update time. It does not claim the balances within every group were freshly fetched.
- A failed/aborted Home list request never advances that time; a failed refresh displays the previously loaded groups as such.
- Group reads its successful-feed timestamp from the store instead of assigning the UI render time. Network offline and reachable-but-stale errors are distinguished; both identify saved balances.
- Store regression tests cover a completed read, an unsuccessful refresh and recovery, plus the no-render-on-unchanged-poll invariant.

## Required validation

- Run `pnpm -C web run typecheck`, `pnpm -C web test`, `pnpm -C web run build` and Chromium PR E2E in GitHub Actions.
- Validate browser Home/Group offline/reconnect with data and check the text with a screen reader.
- Build native Phase A freshness separately: native sync pass status reflects **outbox work**, not automatically proof of successful **incoming feed**. Do not show a balance freshness timestamp from `recordSync` alone.
- Do not claim item 2 complete until photo failures, rejected mutations and pending changes are represented consistently on mobile and web.
