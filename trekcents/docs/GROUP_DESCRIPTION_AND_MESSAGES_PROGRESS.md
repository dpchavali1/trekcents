# Group description + action messages: progress

Plan: docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md (PR #212). The owner accepted every recommendation on 2026-11-14.

## PRs
- #212: plan (docs only).
- #213 M1, branch `m1-error-reasons` (off main): worker `details.reason` + `cloudErrorMessage(code, reason)`.
- #214 M2, branch `m2-leave-and-ownership-messages` (stacked on M1): the Leave preview lists every blocker, Delete group when the owner is alone, handover text, the delete-account message names the groups.
- #215 M3, branch `m3-silent-failures-and-confirmations` (stacked on M2): fixes silent failures and adds confirmations.
- D1, branch `d1-group-description-worker` (off main): done, PR open (see `gh pr list`).
  - `normalizeDescription` / `description()` in `src/domain/groupCommands.ts` (3 lines, 200 characters), `parseSetGroupDescription`.
  - Worker `setGroupDescription` (owner only) + route `v2SetGroupDescription`; audit `GROUP_DESCRIPTION_CHANGED`.
  - History `groupEvents: 2` (an old app's `true` gets renames only); historyModel lines with hi/te.
  - Tests: `worker/test/group-description.test.ts`; `mutation-audit.test.ts` covers the new command (owner-only list too).
  - Docs: DATA_INVENTORY, MUTATION_AUDIT, PRIVACY_POLICY.
  - **Deploy the worker before any app that sends `groupEvents: 2` or `description`.** An old worker rejects both.
- D2 (app + web UI): not started. See plan section 1, PR D2. The client switches history to `groupEvents: 2` there.
- Web parity for M1/M2 messages (web has its own SERVER_MESSAGES map in `web/src/routes/ExpenseDialog.tsx` and its own Leave flow in `Resolution.tsx`): not started.

## Review findings (Codex review of M1–M3, 2026-11-14): all 5 fixed 2026-11-14
- M1 `7e712c8`: timeout/network-error carry reason `NOT_CONFIRMED` ("may or may not have been saved, check first"); pure offline keeps "nothing was changed".
- M2 `0d994b3`: Delete group refreshes only when the user taps OK and leaves; ACCESS_DENIED on a retried delete still removes the phone copy.
- M3 `1f6211f`: edit/delete confirmations use `rememberMessage()`; a failed `setLastRate` no longer says "nothing changed".
- The stack was rebased (M2 onto M1, M3 onto M2 with `--onto`) and force-pushed. Full app suite passes on M3 (2435 tests).

## Next
1. Owner reviews and merges #213 → #214 → #215 (stacked) and the D1 PR.
2. Deploy the worker (D1) before any app build that uses descriptions.
3. D2 (app + web UI), then web parity for M1/M2 messages.
4. Native review of the new hi/te strings (NOT_CONFIRMED message, history lines).

## Node
This shell has no node on PATH. Use `export PATH=~/.nvm/versions/node/v22.22.2/bin:$PATH`.
