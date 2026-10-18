# QA seed group

`scripts/seed-test-group.ts` creates a live group full of scenario data on a MoniSplit API, so you can check a new
app build on your phone against known numbers. Run it after each app update; every run makes a new group and touches
nothing that already exists.

## Run

```
npm run seed:test-group -- [options]
```

Needs Node 22.18+ (the repo asks for 24); no extra packages. A small resolve hook (`scripts/register-ts.mjs`) lets plain
Node run the repo's TypeScript, so the script imports `src/domain` directly and the balances it prints come from the same
code the app uses.

| Option | Meaning |
| --- | --- |
| (none) | Seed **staging** (`https://staging.monisplit.com`). |
| `--extra-groups jpy,approval` (or `all`) | Also make a JPY (zero-decimal) group and an approval-required group. |
| `--phone-name NAME` | Name of the person your phone becomes (default `Me (phone)`). |
| `--unbound-invite` | Plain editor invite (up to 5 uses). You then pick "This is me" in the app, which tests the claim flow. |
| `--invite-hours N` | Invite lifetime, 1-720 (default 168). |
| `--delay-ms N` | Pause between calls (default 150). |
| `--api URL` | A local Worker (`http://localhost:8787` from `wrangler dev`). Only staging and localhost are allowed; production, `workers.dev` and anything else are refused, with no override. |
| `--dry-run` | Print the plan and expected balances, send nothing. |

It prints the target and group names first, then each scenario as it is created (`ok` or `skip`), the expected balances,
and at the end the invite link and code for every group. Only the invite is printed; the throwaway account's token never is.

## Join from the phone

The script registers a throwaway "QA Bot" account that owns the group. For your phone it prints, per group:

- a link `https://<target>/join/<token>`: open it on the phone (it opens the app, or the store page if the app is missing), or
- the bare code: in the app choose Join with code and paste either the link or the code.

The default invite is bound to the person "Me (phone)" and works once, so after joining you are already linked to that
person and the balances below are yours. With `--unbound-invite` you join as a member and choose who you are. The phone
must be a build that points at the same API (staging build for staging). No QR is printed; a terminal QR needs a library.

Joining with an already-existing account's token is not supported: the API only admits accounts through invites, and a
signed-in device's token is not something the product exposes, so the invite is the join path.

## Scenarios

Every expense description starts with `[QA]` and names its scenario. A scenario whose server flag is off (or refused by the
target) is skipped and listed at the end with the server's reason; balances are computed for what was actually created.
Flags: A = `advancedSplits`, R = `recurringExpenses`, S = `settlementRequests`.

| Scenario | Flag | What to verify on the phone |
| --- | --- | --- |
| Equal split, everyone (auto) | | Shared by everyone eligible that day: not Larry (joined later). |
| Equal split, chosen people | | Only Asha, Ravi, Zoë share it. |
| Rounding edge, Rs 100 among 3 | | 33.34 / 33.33 / 33.33, total exactly 100.00. |
| Exact split 70/30 | A | You 700, Asha 300. |
| Percent split 50/30/20 | A | Bot 1000, Ravi 600, Zoë 400. |
| Weighted shares 1:2:3 | A | You 300, Asha 600, Zoë 900. |
| Multiple payers | A | Paid shows you 600 + Asha 400. |
| Itemized receipt result | A | Exact split from items + 5% GST + Rs 50 tip; shares sum to 1,236.50. |
| Foreign currency | | USD 45.50 at 83.25 shows Rs 3,787.88 and the conversion line. |
| Late joiner (Larry, from 10 days ago) | | Excluded from the 20-days-ago expense, included in the 5-days-ago one. |
| Participant who left (Gita) | | Shares her last expense (3 days ago), not the one dated today; shown as no longer sharing. |
| Category variety | | 14 expenses, one per built-in category, with icons and totals by category. |
| Backdated / future-dated | | 95 days ago and +10 days: ordering in the list, included in balances. |
| Large amount | | Rs 12,34,567.89 formats with lakh grouping and dominates balances. |
| Tiny amount | | Rs 0.01 among 3: exactly one person owes 0.01. |
| Unicode / emoji / long description | | Emoji, CJK, Arabic render; the 100-character description truncates cleanly. |
| Receipt attached | | The expense shows a photo (1x1 test image); the others have none. |
| Deleted expense | | Hidden from the list, visible in History; not in balances. |
| Edited expense (revision 2) | | Shows the edited text and Rs 450; History shows the change. |
| Repayments recorded | | Asha paid Bot 300, Zoë paid Asha 150: change balances, not spending totals. |
| Open settlement request | S | A request from QA Bot asking Ravi (a second throwaway account) for Rs 250; it lives on the bot and Ravi sides, not on your phone. |
| Recurring due now / with skipped occurrence | R | Two templates: the rent is due today, the weekly one has its first occurrence skipped and only today's is due. No expense is created until you add it. |
| JPY group (`--extra-groups jpy`) | A for splits | No decimals anywhere; 1000 among 3 is 334/333/333; USD 20.00 at 149.85 is 2,997; 1 yen splits to one person. |
| Approval group (`--extra-groups approval`) | | Editing or deleting an expense asks for approval (QA Bot is the approver and cannot answer; you should see the request sent). |

Not seeded: a settlement request addressed to you (the recipient must already be signed in on a phone when it is sent) and
a pending approval request.

## Expected balances

The script prints, per group, Paid / Share / Repaid / Balance per person plus the suggested payments, positive meaning
"should receive". They are computed with `summarize` and `suggestTransfers` from `src/domain/settle.ts` over the same
expenses it sent (minus any it skipped). Compare with the app's Balances screen. The Rs 12,34,567.89 expense dominates
the main group, so compare the small differences by turning on category filters or reading the per-expense shares.

## Safety and limits

- Default target is staging. The script never seeds production: it accepts only staging and localhost, refuses redirects, and before sending anything checks that the Worker's `/v1/config` reports the matching environment (`staging`, or `development`/`test` locally).
- Unique ids carry a run suffix, so a rerun makes a new group and a replay of the same call cannot duplicate.
- Rate limits: registration is 20 per hour per IP (a run uses 2), group creation 20 per day per account. The script
  pauses between calls and retries 429s and 5xx with backoff.
- Any unexpected error stops the run, prints which scenarios were created, and exits 1. Seeded groups are left in place;
  delete them in the app if you want them gone.
- Pure pieces (scenario plan, expected balances) live in `src/domain/seedScenarios.ts` and are tested in `tests/seedScenarios.test.ts`.

## In-app sample group

The same scenario module also drives "Try with a sample group" in the app (`src/data/sampleGroup.ts`):

- Behind the `sampleGroup` feature flag, off by default. Turn it on with `EXPO_PUBLIC_FEATURES=sampleGroup` for a build.
- Shown on Home when the user has no groups and a cloud account is configured. It creates a real cloud group the
  signed-in person owns alone, with Asha, Ravi and Meera as unclaimed placeholders, then applies `buildSamplePlan`
  through the normal commands. It has its own friendly plan (no `[QA]` wording) and no server-flagged steps, so every
  step is accepted on any target. Settlement requests, receipts, approval and invites are not part of it.
- The group id starts with `sample-`; that prefix is how the app knows it can offer "Delete sample group". That calls
  `v2DeleteGroup`, which hard-deletes a group only when its owner is the only person who has ever had access
  (`GROUP_HAS_MEMBERS` otherwise), then removes it from the phone.
- If a step fails part way, the half-built group is deleted again (best effort) and the error is shown.
- Not covered by tests: the Home buttons themselves, and R2 receipt deletion in `v2DeleteGroup` (same code as the cron).
