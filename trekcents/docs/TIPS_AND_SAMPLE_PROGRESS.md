# Daily tips + sample group (started 2026-11-07)

Owner asked for (1) daily tips so people learn features exist, (2) a way for a user to get a sample group that
shows every scenario.

## 1. Daily tips (branch `feature-tips`)
- In-app only, no push: Home "Tip of the day" card, one new tip per day, dismiss with Got it / ×, "Show me how"
  opens Settings > Help at that answer (expanded). Off/on switch at the bottom of Settings > Help.
- Content: `src/help/tips.ts` (17 tips, en/hi/te, each points at a Help entry id; tips for flagged-off features
  are hidden). Logic: `tipForToday` / `markTipSeen`. Storage: `src/features/app/tipsStore.ts` (AsyncStorage
  `monisplit.tips.v1`). UI: `TipCard.tsx`, `settings/TipsToggle.tsx`. Kill switch flag `dailyTips`.
- Holds back while What's new or the first-group coach line is showing, and when there is no real group.
- Not done: skipping tips for features the person already uses (v1 just rotates through all).
- Tests: `tests/ui/tips.test.tsx`. Full app suite, tsc, lint green on 2026-11-07.
- Left: PR, device check, hi/te native-speaker review (button names already match `resources.json`).

## 2. Sample group
- Already exists: Home "Try with a sample group" (`sampleGroup` flag) creates a cloud group via
  `app.actions.createSampleGroup`, deletable; only offered when Home has no groups. See `src/data/sampleGroup.ts`.
- Found 2026-11-07: the plan (`buildSamplePlan` in `src/domain/seedScenarios.ts`) has only 5 equal-split
  expenses (one among two people) + 1 repayment. `applyPlanSteps` already supports expense / update / delete /
  addPerson / recurring and skips leave, settlement request, receipt, approval. The QA plan in the same file
  shows how to build exact, percent, weighted, several payers, itemized (tax+tip), foreign currency, late joiner,
  edited, deleted and recurring steps.
- The local-only `local:sample-trip` (`src/data/sample.ts`) is legacy: no longer created.
- Worker and admin have no special case for `sample-*` groups, so cloud samples count in admin metrics.
- Proposed plan (awaiting owner OK):
  1. Richer `buildSamplePlan`: add exact, percentage, shares, several payers, itemized bill with tax and tip,
     a foreign-currency expense, a late joiner, one edited and one deleted expense (History), a recurring
     rule, plus the existing repayment. Friendly names, no QA wording. Still skipped: payment request, receipt
     photo, approval, someone leaving (need a second account or server flags).
  2. Offer it beyond empty Home: a button in Settings > Help and a last tip, still one sample at a time.
  3. Inside a sample group: a "This is a sample" notice with Delete sample.
  4. Separate PR: leave `sample-*` groups out of admin metrics.
