# App Review screen recording (automated): progress

Branch `review-recorder`. Apple's 2.1 request (2026-11-02) needs a physical-device recording: launch, sign-in,
typical flow, account deletion. `scripts/record-review.sh` drives HV (iPhone 13 Pro Max, USB) with an XCUITest
project in `tools/review-recorder/` (xcodegen; drives `com.trekcents.app` by bundle ID).

Reviewer code: `~/.config/monisplit/review-code` (chmod 600, never in the repo). Rotate after approval.

## Tests (ReviewFlowTests)

- `testPrepare`: demo note "Paid Rs 450 to Cafe Coffee" in Notes, signs MoniSplit out, leaves Home Screen.
  Run before recording so no personal notes appear.
- `testReviewFlow`: steps 1-7 work on HV, rehearsed step by step (STOP_AFTER checkpoints): cold launch,
  sign-in, Goa Trip, add "Beach shack lunch" Rs 1,800, payments + by person, Notes > Share > Send a Copy >
  MoniSplit > Goa Trip > Save > Inbox banner > Review > Add expense. Not yet run end to end in one go.
  Step 8 `deleteSpareAccount` (sign out, sign in SPARE_EMAIL with the code typed by hand, Delete my account)
  is written but untested.
- `testCleanup` (`--cleanup "Beach shack lunch|Cafe Coffee"`): empties the Inbox, deletes those expenses.
  Goa Trip baseline total: Rs 39,531.40.
- `testShareOnly`, `testControlCenterDump`: rehearsal helpers.

## Status 2026-11-07: recorded

Full flow (steps 1-8) recorded in one QuickTime take on HV, all steps passed, cleanup done. Notes updated
(`docs/APP_REVIEW_NOTES.md`). Stray "PR23 test" group renamed by the owner (groups can't be deleted; archive
and "Remove from this phone" are local only and come back after sign-in). MoniSplit added to the share sheet's
Favorites by hand, so the share step needs no swiping.

Script flags: `--prepare`, `--delete-only` (step 8 alone, rehearsal), `--cleanup` (signs the reviewer back in
first), `--stop-after STEP`.

## Left

1. Owner: attach the recording to the App Store Connect reply and paste the notes; resubmit.
2. Phone: set Auto-Lock back; rotate the reviewer code after approval.

Gotchas: React Native drops keys from burst `typeText` (type one char at a time); `devicectl` can't terminate
by bundle ID (use `app.terminate()`); Notes share opens in "Share a Link" mode; swipes starting on a share
cell can open that app (drag from the row's right edge instead).

## Decided 2026-11-07

- Recording: QuickTime on the Mac (owner starts/stops it). Spare account: trekcents.contact+review@gmail.com;
  owner types its emailed code on the phone when the run pauses (waits up to 5 minutes).
- Next: run testPrepare, owner starts QuickTime, then
  `scripts/record-review.sh --spare-email trekcents.contact+review@gmail.com`; first as a dry run to test step 8.
