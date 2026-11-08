#!/usr/bin/env bash
# Drives MoniSplit on a connected iPhone through the App Review flow (sign-in, demo group, add expense,
# balances, Share to MoniSplit from Notes, account deletion) while you screen-record it.
#
# Usage: scripts/record-review.sh --spare-email ADDRESS [--device UDID] [--stop-after STEP]
#   --spare-email  a throwaway account whose deletion is shown; you type its emailed code on the phone
#                  when the run pauses at the code field. The reviewer account is never deleted.
#   --stop-after   dump the screen after a step and stop (launch, signin, ...) — for editing the flow.
#   --cleanup PREFIX  instead of the flow, delete expenses in the open group whose row starts with PREFIX
#                  (e.g. "Beach shack lunch" after a rehearsal; the flow adds a real expense to the demo group).
#
# Needs: the release build installed on the phone (scripts/build-ios.sh device + devicectl install),
# phone unlocked with Settings > Developer > Enable UI Automation on, xcodegen (brew install xcodegen),
# and the reviewer code in ~/.config/monisplit/review-code (never in the repo).
set -euo pipefail

DEVICE=""; SPARE=""; STOP=""; TEST=testReviewFlow; CLEANUP=""
while [ $# -gt 0 ]; do
  case "$1" in
    --prepare) TEST=testPrepare ;;
    --delete-only) TEST=testDeleteOnly ;;
    --cleanup) TEST=testCleanup; CLEANUP="${2:?}"; shift ;;
    --device) DEVICE="${2:?}"; shift ;;
    --spare-email) SPARE="${2:?}"; shift ;;
    --stop-after) STOP="${2:?}"; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
  shift
done

CODE_FILE="$HOME/.config/monisplit/review-code"
CODE=""; [ -s "$CODE_FILE" ] && CODE="$(cat "$CODE_FILE")"
[ -n "$CODE" ] || echo "No $CODE_FILE: type the reviewer code on the phone when the run waits at the code field."
if [ -z "$DEVICE" ]; then
  DEVICE=$(xcrun devicectl list devices 2>/dev/null | grep -E 'iPhone.*physical' | grep -E 'available|connected' \
    | grep -oE '[0-9A-F]{8}-[0-9A-F]{16}' | head -1)
fi
[ -n "$DEVICE" ] || { echo "No iPhone found; connect one or pass --device." >&2; exit 1; }

cd "$(dirname "$0")/../tools/review-recorder"
xcodegen generate --quiet

LOG=build/review-flow.log; mkdir -p build
set +e
TEST_RUNNER_REVIEW_EMAIL="reviewdpapps@proton.me" TEST_RUNNER_REVIEW_CODE="$CODE" \
TEST_RUNNER_SPARE_EMAIL="$SPARE" TEST_RUNNER_STOP_AFTER="$STOP" TEST_RUNNER_CLEANUP_PREFIX="$CLEANUP" \
  xcodebuild test -project ReviewRecorder.xcodeproj -scheme ReviewRecorder -destination "id=$DEVICE" \
  -derivedDataPath build -allowProvisioningUpdates -only-testing:"UITests/ReviewFlowTests/$TEST" >"$LOG" 2>&1
STATUS=$?
set -e
grep -E -- '--- step done|stopped after|error:|failed|\*\* TEST' "$LOG" | head -40
echo "Full log: tools/review-recorder/$LOG"
exit $STATUS
