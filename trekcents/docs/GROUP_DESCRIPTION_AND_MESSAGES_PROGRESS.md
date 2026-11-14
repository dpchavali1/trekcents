# Group description + action messages: progress

Plan: docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md (PR #212). The owner accepted every recommendation on 2026-11-14.

## PRs
- #212: plan (docs only).
- #213 M1, branch `m1-error-reasons` (off main): worker `details.reason` + `cloudErrorMessage(code, reason)`.
- #214 M2, branch `m2-leave-and-ownership-messages` (stacked on M1): the Leave preview lists every blocker, Delete group when the owner is alone, handover text, the delete-account message names the groups.
- #215 M3, branch `m3-silent-failures-and-confirmations` (stacked on M2): fixes silent failures and adds confirmations.
- D1, branch `d1-group-description-worker` (off main): **work in progress, not pushed as a PR yet.**
  - Done:
    - `normalizeDescription` / `description()` in `src/domain/groupCommands.ts` (3 lines, 200 characters).
    - `parseSetGroupDescription`.
    - Worker `setGroupDescription` + route `v2SetGroupDescription`.
    - Audit type `GROUP_DESCRIPTION_CHANGED`.
    - History `groupEvents: 2` (an old app's `true` gets renames only).
    - historyModel lines (the hi/te strings for '{0} changed what the group is for', '{0} removed the group description' and 'Now: “{0}”' are NOT yet in resources.json).
    - `worker/test/group-description.test.ts` (5 tests pass).
  - Left:
    - Add `v2SetGroupDescription` to KIND in `worker/test/mutation-audit.test.ts` (the only full-suite failure), plus `policy-matrix` if it lists commands.
    - Add the hi/te strings above.
    - Docs: `docs/DATA_INVENTORY.md` (groups row + audit), `docs/MUTATION_AUDIT.md`, `PRIVACY_POLICY.md:11`.
    - Commit and open the PR.
  - **Deploy the worker before any app that sends `groupEvents: 2` or `description`.** An old worker rejects both.
- D2 (app + web UI): not started. See plan section 1, PR D2. The client switches history to `groupEvents: 2` there.
- Web parity for M1/M2 messages (web has its own SERVER_MESSAGES map in `web/src/routes/ExpenseDialog.tsx` and its own Leave flow in `Resolution.tsx`): not started.

## Review findings to fix (Codex review of M1–M3, 2026-11-14)
1. **P2, M1, `src/data/session.ts` OFFLINE text.**
   - Problem: a timeout or lost response also maps to OFFLINE, so "nothing was changed" can be false.
   - Fix: separate "not sent" from "unconfirmed" (`timeout`/`network-error` after sending). The unconfirmed message tells the user to check the current state before retrying.
2. **P2, M2, MembershipSheet `deleteGroup()` from GroupScreen.**
   - Problem: `removeFromPhone`, then `app.changed()`, makes GroupScreen show "isn't on this phone" and unmounts the success message.
   - Fix: navigate home with the result (e.g. `onLeft`) before refreshing, or show the confirmation on Home.
3. **P2, M2, `membershipActions.deleteGroup`.**
   - Problem: on a retry after a lost response, the server answers ACCESS_DENIED (the rows are gone), so the stale local group is never removed.
   - Fix: treat ACCESS_DENIED as already deleted and still run `removeFromPhone`, as `deleteSampleGroup` does.
4. **P2, M3, ExpenseSheet confirmations.**
   - Problem: the interpolated `tr()` text is passed to GroupScreen, which calls `tr()` again, so hi/te show a missing-translation marker.
   - Fix: use `rememberMessage()` for both the edit and delete confirmations.
5. **P1, M3, ExpenseSheet `saveEdit` catch.**
   - Problem: if `setLastRate` fails after `updateExpense` committed, it says "nothing changed".
   - Fix: wrap `setLastRate` in its own try/catch (ignore it, or show a soft note) so a saved edit still confirms and refreshes.

Fix 1 belongs on M1, 2 and 3 on M2, 4 and 5 on M3. Rebase the stack afterwards.

## Node
This shell has no node on PATH. Use `export PATH=~/.nvm/versions/node/v22.22.2/bin:$PATH`.
