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

## Left

1. Spare email from the owner; test step 8.
2. Recording: HV's Control Center has no Screen Recording control. Owner adds it, then the test starts/stops
   it (helper not written yet), or record with QuickTime (New Movie Recording, source = HV) instead.
3. Full run: `testPrepare`, start recording, `scripts/record-review.sh --spare-email ADDRESS`, stop, then cleanup.
4. Update `docs/APP_REVIEW_NOTES.md`: "Settings > Account > Delete account"; deletion shown on a spare account;
   Share step uses the note's Share button > Send a Copy.
5. Reviewer account has a stray "PR23 test" group; delete before recording.

Gotchas: React Native drops keys from burst `typeText` (type one char at a time); `devicectl` can't terminate
by bundle ID (use `app.terminate()`); Notes share opens in "Share a Link" mode; swipes starting on a share
cell can open that app (drag from the row's right edge instead).

## Decided 2026-11-07

- Recording: QuickTime on the Mac (owner starts/stops it). Spare account: trekcents.contact+review@gmail.com;
  owner types its emailed code on the phone when the run pauses (waits up to 5 minutes).
- Next: run testPrepare, owner starts QuickTime, then
  `scripts/record-review.sh --spare-email trekcents.contact+review@gmail.com`; first as a dry run to test step 8.
