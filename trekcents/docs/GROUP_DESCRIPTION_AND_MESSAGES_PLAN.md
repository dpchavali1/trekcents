# Group description + action messages plan (2026-11-14)

Two owner requests:
1. A group can carry a short text saying what it is for, set at create time and editable later.
2. Every action tells the user whether it worked; a failure says **why** and **what they can do next**
   (e.g. Leave group: why you can't leave yet and your options).

Status: plan approved 2026-11-14 with all recommended answers in section 3. Next: M1.

---

## 1. Group description

### What already exists (no migration needed)
- D1 `groups.description TEXT` since `worker/migrations/0001_init.sql:5`.
- `parseCreateGroup` accepts optional `description`, limit `LIMITS.description = 200` (`src/domain/groupCommands.ts:8,93`).
- Worker create stores it (`worker/src/groups.ts:35,44`); feed doc carries it (`worker/src/docs.ts:23`).
- `GroupDoc.description?` exists (`src/domain/schema.ts:20`); app stores the whole doc in `groups.server_json`.
- Old app versions ignore the extra field safely.

### What is missing
- No UI sets or shows it (app, web, invite preview, guest page).
- No edit command. `createGroupRequest` / `createLocalGroup` drop it (`src/data/groupActions.ts:99,134`).
- `text()` allows newlines/control chars and has no "clear" value.

### PR D1 — worker + domain: edit command
- `parseSetGroupDescription` in `src/domain/membershipCommands.ts`: `{ groupId, description: string | null }`;
  empty after trim = `null` (clears). Single line or up to 3 lines (decision 3.2); strip control chars.
- `setGroupDescription` in `worker/src/membership.ts`, copied from `renameGroup` (:758): owner only,
  accessGuard, same value = no-op, revision bump, change feed, audit `GROUP_DESCRIPTION_CHANGED`.
  No push (decision 3.3).
- Route `v2SetGroupDescription` (`worker/src/index.ts:55`).
- History: add type to `GROUP_HISTORY_TYPES` (`src/domain/history.ts:9`); first check old apps
  fall back safely on unknown types in `historyModel`.
- Tests: copy `worker/test/group-rename.test.ts`; add create-with-description cases to
  `worker/test/groups.test.ts` and `tests/domain/groupCommands.test.ts`; register in
  `worker/test/mutation-audit.test.ts` and `policy-matrix.test.ts`.
- Docs (same PR, per AGENTS.md): `docs/DATA_INVENTORY.md:46,53,84`, `docs/MUTATION_AUDIT.md:71`,
  `PRIVACY_POLICY.md:11` (+ :50/:54 if shown on invite preview / guest page).
- Admin stays blind to it (ADR-005, `worker/src/admin/groups.ts:7`). Logging already excludes descriptions.
- **Deploy worker before any app/web build that sends `description`** (`record()` rejects unknown keys on old workers).

### PR D2 — app + web UI
- Create: optional "What is this group for?" field under the name in `CreateGroupSheet.tsx`
  (placeholder from the chosen purpose chip, e.g. "Goa trip, Dec 12–16"); pass through `createGroupRequest`
  and `createLocalGroup`.
- Group screen: show description under the `<Heading>` (`GroupScreen.tsx:613`), muted, max 3 lines.
- Edit: "Edit description" next to Rename for owners (`GroupScreen.tsx:775`), sheet copied from
  `RenameGroupSheet.tsx`. Local-only groups: decision 3.4.
- Home card: no (keeps cards compact); Home search matches description too (`HomeScreen.tsx:71`).
- Join preview (app `JoinSheet.tsx:143`, web `Join.tsx`): decision 3.5.
- Web: create (`web/src/groups/api.ts:43`), group page + edit (`web/src/routes/Group.tsx:409`).
- Guest view-only page (`worker/src/guestReport.ts:200`) and CSV/report: decision 3.5.
- Tests: `tests/ui/renameGroup.test.tsx`, `groupPurposeChips.test.tsx`, `web/test/rename-group.test.tsx` patterns.
- i18n: new strings in `src/i18n/resources.json` + `web/src/i18n/webResources.json` (hi/te need native review).

---

## 2. Action messages (success, failure reason, next step)

Audit result: every worker error code has a client case in `cloudErrorMessage` (`src/data/session.ts:68`),
but the client keeps only the code, and several codes are reused for very different reasons. So the
user often sees "You can't do that right now." when the server knew exactly why. There are also a few
silent failures and missing success confirmations.

### PR M1 — carry the specific reason end to end (foundation)
- Worker: every `commandError` gets a machine `reason` in details (e.g. `OWNER_ACTIVE_RECENTLY`,
  `NOT_LONGEST_MEMBER`, `OWNER_NOT_REMOVABLE`, `CATEGORY_LIMIT`, `RECURRING_LIMIT`, `PARTICIPANT_LIMIT`,
  `OPEN_PAYMENT_REQUEST_LIMIT`, `TRANSFER_ALREADY_WAITING`, `CHANGES_SAVED_COSTS`, `ONLY_REQUESTER_CAN_CANCEL`, …).
  Codes stay as they are, so old apps are unaffected.
- Client: `CloudResult` keeps `reason` (today `toCommandErrorCode` drops it); `cloudErrorMessage(code, reason)`
  looks up a translated text per reason, falls back to the code text. Raw English worker messages are never shown.
- Fix global texts that are wrong in most places:
  - `OFFLINE` currently always says "Creating or joining a group needs internet." → "You're offline. This needs
    internet; nothing was changed. Try again when you're connected." (keep the old text only for create/join).
  - `SERVICE_BUSY` says "It will try again shortly", but one-off actions don't retry → "Can't reach MoniSplit
    right now. Nothing was changed. Try again in a minute."
- Test: a table test that every `reason` the worker can emit has a client text (like `i18nCoverage.test.ts`).

### PR M2 — leave / remove / ownership / delete account
Leave group today is mostly good (only owner → "Make someone else owner"; open requests → "Open requests";
balance → Settle / Transfer / Write off). Gaps:

| Gap | Fix |
|---|---|
| "Leaving would change saved costs" is not in the preview; the Leave button shows, then fails with "Something in the request was not valid." (`worker/src/membership.ts:150`) | Add `CHANGES_SAVED_COSTS` to the preview blockers. Text: "Leaving now would change how some saved expenses are split. Ask the owner to edit the expenses dated after you last took part, then try again." |
| Owner who is alone can't leave and gets sent to "Make someone else owner", which says "Nobody else has joined". The app never offers Delete group (only wired for the sample). | Owner alone: "You're the only one in this group. Delete it, or invite someone and make them owner first." with **Delete group** (server already allows deleting when nobody else is in) and **Invite**. Decision 3.1. |
| Open requests and a balance: only the requests notice shows | List all blockers in order: "Before you can leave: 1. finish 2 open requests, 2. clear your balance of ₹450." |
| Owner notice doesn't say the handover must be accepted | "…They have to accept under Requests before you can leave." |
| Handover success says "Ownership was handed over." but it is only a request (`TransferOwnerSheet.tsx:28`) | "Sent to {name}. They become owner once they accept under Requests." |
| Second handover while one is waiting: generic text | "You already asked someone to take over. Cancel that request under Requests first." |
| "Remove from group" shows for co-owners, then fails with "Your role can't do that" (`PeopleSheet.tsx:283`) | Hide for owners, or explain: "Owners can't be removed. They can leave themselves." |
| Take over as owner fails with "You can't do that right now." (`GroupScreen.tsx:487`) | "The owner used the app recently. You can take over after {N} days without activity." / "{Name} has been in the group longest and gets the first chance." |
| Removing a person who hasn't joined can be rejected during sync with the generic invalid text | Same `CHANGES_SAVED_COSTS` text. |
| Delete account with an unsettled balance says "This person's balance isn't settled yet" and names no group (`SettingsSheet.tsx:372`) | Worker returns group names: "You still owe or are owed money in: Goa trip, Flat. Settle up or leave those groups, then try again." |

### PR M3 — silent failures and missing confirmations
High (silent):
- Dismiss payment request fails silently (`GroupScreen.tsx:383`) → "Couldn't dismiss it. {reason}"
- Invite links list fails silently (`InviteSheet.tsx:39`) → "Couldn't load your invite links. {reason}" + Try again.
- Archive / Pin have no error handling (`HomeScreen.tsx:141,149`) → "Couldn't archive. Try again."

Medium:
- Raw `(err as Error).message` shown (untranslated, technical) in `ExpenseSheet.tsx:124`, `PeopleSheet.tsx:154`,
  `ManageCategoriesSheet.tsx:31`, `CategoryPicker.tsx:48` → "Couldn't save on this phone. Try again."
- `LIMIT_REACHED` one text for four limits → per-limit text via M1 reasons (categories, recurring, people, open payment requests).
- Missing link base shows "Something in the request was not valid." (`GuestLinkSheet.tsx:85`, `ExportSheet.tsx:62`)
  → "View-only links aren't available in this build."

Low (success confirmations, short toast/notice):
- Expense edit / delete (`ExpenseSheet.tsx:121,175`): "Changes saved." / "Deleted." (+ "uploads when you're online"
  if offline; "Sent for approval." in approval groups).
- Approve / Reject / Cancel request (`RequestsSheet.tsx:121`): "Approved." / "Rejected." / "Request cancelled."
- Archive: "Archived. Find it under Show archived." Remove from phone: "Removed from this phone. It's still there for the others."
- Approval switch (`GroupScreen.tsx:474`): "Approval is now on: edits and deletes need everyone to agree."
- Remove unjoined person (`PeopleSheet.tsx:296`): "{name} won't be in new expenses."
- Links that fail to open (`SettingsSheet.tsx:543,631,646`) and failed share (`GroupScreen.tsx:367`, `Dashboard.tsx:381`):
  "Couldn't open it. Visit {url}." / "Couldn't open sharing."

Rule going forward (add to AGENTS.md in M1): every user action shows a result. Failures say why and the next step,
never a raw server message, never silent; offline-queued changes say they will upload later.

---

## 3. Owner decisions (decided 2026-11-14: every recommendation accepted)
1. Owner alone in a group: offer **Delete group** from the Leave flow? (recommended: yes, with a typed/second-tap confirm)
2. Description: single line, or up to 3 lines? Limit stays 200 characters. (recommended: up to 3 lines)
3. Description edits: silent (history entry only), or push like rename? (recommended: history only, no push)
4. Local-only (no cloud) groups: allow description at create + edit? (recommended: yes; rename isn't offered there today)
5. Where else does the description show: invite preview before joining, guest view-only page, CSV/report?
   (recommended: invite preview yes for signed-in users; guest page and CSV no for now)

## 4. Order and deploy
M1 → M2 → M3 → D1 → D2. Worker changes (M1, M2 worker part, D1) deploy before app/web builds that depend on them.
Every PR: hi/te strings added, then native review (same open item as earlier PRs).
